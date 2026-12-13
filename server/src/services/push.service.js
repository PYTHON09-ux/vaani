import { PushSubscription } from '../models/PushSubscription.js';
import { NotificationSettings, DEFAULT_SETTINGS } from '../models/NotificationSettings.js';
import { ConversationMember } from '../models/ConversationMember.js';
import { Conversation } from '../models/Conversation.js';
import { Message } from '../models/Message.js';
import { User } from '../models/User.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';
import { isOnline } from './realtime.js';

// PRIVACY: push payloads carry only identifiers (kind + conversation/message/call ids). Message text never
// travels through Google/Apple/Mozilla push servers. The service worker fetches what it may display from
// GET /api/notifications/preview using the user's own session, and the server applies the user's preview setting.

let transport = null; // injectable for tests
export const setPushTransport = (fn) => { transport = fn; };
export const pushConfigured = () => !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
export const pushAvailable = () => pushConfigured() || !!transport;

let vapidReady = false;
async function send(sub, body, opts) {
  if (transport) return transport(sub, body, opts);
  const wp = (await import('web-push')).default;
  if (!vapidReady) { wp.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY); vapidReady = true; }
  return wp.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, body, { TTL: opts.ttl, urgency: opts.urgency });
}

const SUFFIXES = () => ['fcm.googleapis.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com', ...env.PUSH_ENDPOINT_ALLOWLIST.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)];
export function endpointAllowed(endpoint) {
  try {
    const u = new URL(endpoint);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return SUFFIXES().some((s) => host === s || host.endsWith(`.${s}`));
  } catch { return false; }
}

export async function getSettings(userId) {
  return (await NotificationSettings.findOne({ userId }).lean()) ?? { ...DEFAULT_SETTINGS };
}
export async function updateSettings(userId, patch) {
  return NotificationSettings.findOneAndUpdate({ userId }, { $set: patch }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean();
}

export async function saveSubscription(user, session, { endpoint, keys }, userAgent) {
  if (!pushAvailable()) throw new ApiError(503, 'PUSH_UNAVAILABLE', 'Push notifications are not configured on this server.');
  if (!endpointAllowed(endpoint)) throw new ApiError(400, 'ENDPOINT_NOT_ALLOWED', 'That push service is not supported.');
  // The same browser can be used by different people in turn: the latest signed-in user owns the endpoint.
  await PushSubscription.findOneAndUpdate({ endpoint }, { $set: { userId: user._id, sessionId: session._id, p256dh: keys.p256dh, auth: keys.auth, userAgent, failures: 0 } }, { upsert: true, new: true });
}
export const removeSubscription = (userId, endpoint) => PushSubscription.deleteOne({ userId, endpoint });
export const removeSessionSubscriptions = (sessionId) => PushSubscription.deleteMany({ sessionId });

const FAILURE_LIMIT = 5;
export async function sendToUser(userId, payload, { ttl = 3600, urgency = 'normal' } = {}) {
  if (!pushAvailable()) return 0;
  const subs = await PushSubscription.find({ userId });
  const body = JSON.stringify({ v: 1, ...payload });
  let delivered = 0;
  await Promise.all(subs.map(async (sub) => {
    try {
      await send(sub, body, { ttl, urgency });
      delivered += 1;
      await PushSubscription.updateOne({ _id: sub._id }, { lastSuccessAt: new Date(), failures: 0 });
    } catch (err) {
      const code = err?.statusCode;
      if (code === 404 || code === 410) await PushSubscription.deleteOne({ _id: sub._id }); // subscription is gone for good
      else {
        const updated = await PushSubscription.findOneAndUpdate({ _id: sub._id }, { $inc: { failures: 1 } }, { new: true });
        if (updated && updated.failures >= FAILURE_LIMIT) await PushSubscription.deleteOne({ _id: sub._id });
        logger.warn('Push delivery failed', { status: code, error: err?.message });
      }
    }
  }));
  return delivered;
}

const isMuted = (m) => !!(m?.mutedUntil && m.mutedUntil > new Date());

// Can we reach this user with a call-ring notification?
export async function canRing(userId, conversationId) {
  if (!pushAvailable()) return false;
  const [settings, subs, member] = await Promise.all([getSettings(userId), PushSubscription.countDocuments({ userId }), ConversationMember.findOne({ conversationId, userId })]);
  return settings.enabled && settings.calls && subs > 0 && !isMuted(member);
}

const MENTION = /(^|[^\w])@([a-z0-9_]{3,24})\b/gi;

// Notifies offline recipients of a new message. Never throws into the send path.
export async function notifyNewMessage(convo, msg, sender) {
  if (!pushAvailable() || msg.type === 'system') return;
  const recipients = msg.recipients.filter((r) => !isOnline(r)); // anyone with a live socket already got it in-app
  if (!recipients.length) return;
  const isGroup = convo.type === 'group';
  const [members, usernames] = await Promise.all([
    ConversationMember.find({ conversationId: convo._id, userId: { $in: recipients } }),
    isGroup && msg.text?.includes('@') ? User.find({ _id: { $in: recipients } }).select('username') : [],
  ]);
  const muted = new Map(members.map((m) => [m.userId.toString(), isMuted(m)]));
  const named = new Set([...(msg.text ?? '').matchAll(MENTION)].map((m) => m[2].toLowerCase()));
  const mentioned = new Set(usernames.filter((u) => named.has(u.username)).map((u) => u._id.toString()));

  await Promise.all(recipients.map(async (r) => {
    const id = r.toString();
    if (muted.get(id)) return;
    const s = await getSettings(r);
    const mention = mentioned.has(id);
    if (!s.enabled || !(mention || (isGroup ? s.groups : s.messages))) return;
    await sendToUser(r, { kind: 'message', conversationId: convo._id.toString(), messageId: msg._id.toString(), mention }, { ttl: 24 * 3600 });
  }));
}

export async function notifyIncomingCall(call, calleeId) {
  await sendToUser(calleeId, { kind: 'call', conversationId: call.conversationId, callId: call.id }, { ttl: 45, urgency: 'high' });
}
export async function notifyMissedCall(call, calleeId) {
  const s = await getSettings(calleeId);
  if (!s.enabled || !s.calls) return;
  await sendToUser(calleeId, { kind: 'missed_call', conversationId: call.conversationId, callId: call.id }, { ttl: 24 * 3600 });
}

const clip = (t, n = 140) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
const GENERIC = { title: 'Vaani', body: 'New message', url: '/app', tag: 'vaani' };

// What the service worker may display for a push. Applies membership checks and the user's preview setting.
export async function buildPreview(user, { kind, conversationId, messageId, callId }) {
  const s = await getSettings(user._id);
  if (!s.enabled) return { show: false };
  const level = s.preview;
  const { activeCallFor } = await import('./call.service.js');
  const { previewFor } = await import('./message.service.js');
  const member = conversationId ? await ConversationMember.findOne({ conversationId, userId: user._id }) : null;
  if (!member) return { show: false }; // not (or no longer) a member: reveal nothing
  const convo = await Conversation.findById(conversationId);
  const url = `/app/c/${conversationId}`;

  if (kind === 'message') {
    const m = await Message.findOne({ _id: messageId, conversationId });
    if (!m || m.deletedAt || (m.expiresAt && m.expiresAt <= new Date())) return { show: false };
    if (level === 'none') return { show: true, title: 'Vaani', body: 'Open Vaani to see what’s new', url: '/app', tag: 'vaani' };
    if (level === 'generic') return { show: true, ...GENERIC };
    const sender = await User.findById(m.senderId).select('displayName');
    const title = convo.type === 'group' ? `${sender?.displayName ?? 'Someone'} in ${convo.name}` : sender?.displayName ?? 'Someone';
    if (level === 'sender') return { show: true, title, body: 'New message', url, tag: conversationId };
    const { Attachment } = await import('../models/Attachment.js');
    const atts = m.attachments?.length ? await Attachment.find({ _id: { $in: m.attachments } }) : [];
    return { show: true, title, body: clip(previewFor(m.type, atts, m.text).text), url, tag: conversationId };
  }

  if (kind === 'call') {
    const c = activeCallFor(user._id);
    if (!c || c.id !== callId || c.calleeId !== user._id.toString() || c.status !== 'ringing') return { show: false }; // already answered/ended
    const caller = await User.findById(c.callerId).select('displayName');
    const name = level === 'full' || level === 'sender' ? caller?.displayName : null;
    return {
      show: true, title: name ? `${name} is calling` : 'Incoming call', body: `${c.video ? 'Video' : 'Voice'} call`, url: `${url}?call=${callId}`, tag: `call-${callId}`,
      requireInteraction: true, callId, actions: [{ action: 'accept', title: 'Answer' }, { action: 'decline', title: 'Decline' }],
    };
  }

  if (kind === 'missed_call') {
    const { Call } = await import('../models/Call.js');
    const call = await Call.findOne({ _id: callId, calleeId: user._id });
    if (!call) return { show: false };
    const caller = level === 'full' || level === 'sender' ? await User.findById(call.callerId).select('displayName') : null;
    return { show: true, title: caller ? `Missed call from ${caller.displayName}` : 'Missed call', body: `${call.video ? 'Video' : 'Voice'} call`, url, tag: `missed-${callId}` };
  }
  return { show: false };
}
