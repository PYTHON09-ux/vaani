import crypto from 'node:crypto';
import { Call } from '../models/Call.js';
import { User, toPublic } from '../models/User.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';
import { requireMember } from './membership.js';
import { emitToUsers, isOnline } from './realtime.js';
import { sendSystemMessage } from './message.service.js';
import { canRing, notifyIncomingCall, notifyMissedCall } from './push.service.js';

// Live-call registry. In-process: Phase 7 moves this (and presence) to Redis for multi-instance deployments.
const live = new Map(); // callId -> { id, callerId, calleeId, conversationId, video, status, timer, answeredAt }
const inCall = new Map(); // userId -> callId
const graceTimers = new Map(); // userId -> Timeout

const idStr = (x) => x.toString();
const other = (c, userId) => (c.callerId === idStr(userId) ? c.calleeId : c.callerId);

function requireParticipant(userId, callId) {
  const c = live.get(callId);
  if (!c || (c.callerId !== idStr(userId) && c.calleeId !== idStr(userId))) throw new ApiError(404, 'CALL_NOT_FOUND', 'This call is no longer active.');
  return c;
}

// Ends a call exactly once: persists the outcome, frees both users, notifies both sides, logs it in the chat.
async function finish(c, status, reason) {
  if (!live.has(c.id)) return;
  live.delete(c.id);
  clearTimeout(c.timer);
  inCall.delete(c.callerId); inCall.delete(c.calleeId);
  const endedAt = new Date();
  const durationSec = c.answeredAt ? Math.max(0, Math.round((endedAt - c.answeredAt) / 1000)) : 0;
  await Call.updateOne({ _id: c.id }, { status, endReason: reason, endedAt, durationSec });
  emitToUsers([c.callerId, c.calleeId], 'call:ended', { callId: c.id, reason, durationSec });
  if (status === 'missed' && !isOnline(c.calleeId)) notifyMissedCall(c, c.calleeId).catch((e) => logger.warn('Missed-call push failed', { error: e.message }));
  try {
    const caller = await User.findById(c.callerId);
    const convo = (await requireMember(c.callerId, c.conversationId)).convo;
    const kind = status === 'ended' && durationSec > 0 ? 'call_ended' : status === 'declined' ? 'call_declined' : 'call_missed';
    await sendSystemMessage(convo, caller, kind, { data: { video: c.video, durationSec, callId: c.id } });
  } catch (err) { logger.warn('Could not log call in chat', { error: err.message }); }
}

async function logUnconnected(me, convo, callee, video, status, reason) {
  const doc = await Call.create({ conversationId: convo._id, callerId: me._id, calleeId: callee, video, status, endReason: reason, endedAt: new Date() });
  await sendSystemMessage(convo, me, 'call_missed', { data: { video, durationSec: 0, callId: doc._id.toString() } });
}

export async function inviteCall(me, { conversationId, video }) {
  const { convo } = await requireMember(me._id, conversationId);
  if (convo.type !== 'direct') throw new ApiError(400, 'NOT_SUPPORTED', 'Group calls are not available yet.');
  const calleeId = convo.members.find((m) => !m.equals(me._id));
  const callee = await User.findOne({ _id: calleeId, status: 'active' });
  if (!callee) throw new ApiError(404, 'NOT_FOUND', 'User not found.');
  if (inCall.has(idStr(me._id))) throw new ApiError(409, 'ALREADY_IN_CALL', 'You are already in a call.');
  if (inCall.has(idStr(calleeId))) { await logUnconnected(me, convo, calleeId, video, 'busy', 'busy'); throw new ApiError(409, 'BUSY', `${callee.displayName} is on another call.`); }
  // An offline callee can still be rung through a push notification if they have enabled it.
  const viaPush = !isOnline(calleeId);
  if (viaPush && !(await canRing(calleeId, convo._id))) { await logUnconnected(me, convo, calleeId, video, 'missed', 'unavailable'); throw new ApiError(409, 'UNAVAILABLE', `${callee.displayName} is offline right now.`); }

  const doc = await Call.create({ conversationId: convo._id, callerId: me._id, calleeId, video });
  const c = { id: idStr(doc._id), callerId: idStr(me._id), calleeId: idStr(calleeId), conversationId: idStr(convo._id), video, status: 'ringing', answeredAt: null };
  live.set(c.id, c); inCall.set(c.callerId, c.id); inCall.set(c.calleeId, c.id);
  c.timer = setTimeout(() => finish(c, 'missed', 'timeout').catch((e) => logger.error('Call timeout failed', { error: e.message })), env.CALL_RING_TIMEOUT_MS);
  emitToUsers([calleeId], 'call:incoming', { callId: c.id, conversationId: c.conversationId, video, caller: toPublic(me) });
  if (viaPush) notifyIncomingCall(c, calleeId).catch((e) => logger.warn('Call push failed', { error: e.message }));
  return { callId: c.id, callee: toPublic(callee), viaPush };
}

export async function acceptCall(me, { callId }) {
  const c = requireParticipant(me._id, callId);
  if (c.calleeId !== idStr(me._id) || c.status !== 'ringing') throw new ApiError(409, 'INVALID_STATE', 'This call cannot be answered.');
  c.status = 'active'; c.answeredAt = new Date(); clearTimeout(c.timer);
  await Call.updateOne({ _id: c.id }, { status: 'active', answeredAt: c.answeredAt });
  emitToUsers([c.callerId], 'call:accepted', { callId: c.id });
  return { callId: c.id, video: c.video };
}

export async function rejectCall(me, { callId }) {
  const c = requireParticipant(me._id, callId);
  if (c.calleeId !== idStr(me._id) || c.status !== 'ringing') throw new ApiError(409, 'INVALID_STATE', 'This call cannot be declined.');
  await finish(c, 'declined', 'declined');
  return {};
}

// Either side may hang up. The caller cancelling a ringing call counts as missed for the callee.
export async function endCall(me, { callId }, reason = 'hangup') {
  const c = requireParticipant(me._id, callId);
  if (c.status === 'ringing') await finish(c, c.callerId === idStr(me._id) ? 'missed' : 'declined', c.callerId === idStr(me._id) ? 'cancelled' : 'declined');
  else await finish(c, 'ended', reason);
  return {};
}

// WebRTC signaling relay. Only the two participants of a live call may signal, and only to each other.
export function relaySignal(me, { callId, kind, data }) {
  const c = requireParticipant(me._id, callId);
  if (c.status !== 'active') throw new ApiError(409, 'INVALID_STATE', 'The call has not been answered.');
  emitToUsers([other(c, me._id)], 'call:signal', { callId, kind, data });
  return {};
}

export function relayMedia(me, { callId, audio, video }) {
  const c = requireParticipant(me._id, callId);
  emitToUsers([other(c, me._id)], 'call:media', { callId, audio, video });
  return {};
}

// Long-polling clients can drop for a few seconds; only end the call if the user doesn't come back.
export function onUserOffline(userId) {
  const callId = inCall.get(idStr(userId));
  if (!callId) return;
  clearTimeout(graceTimers.get(idStr(userId)));
  graceTimers.set(idStr(userId), setTimeout(() => {
    graceTimers.delete(idStr(userId));
    const c = live.get(callId);
    if (c && !isOnline(userId)) finish(c, c.status === 'ringing' ? 'missed' : 'ended', 'connection_lost').catch(() => {});
  }, env.CALL_DISCONNECT_GRACE_MS));
}
export const onUserOnline = (userId) => { clearTimeout(graceTimers.get(idStr(userId))); graceTimers.delete(idStr(userId)); };
// A callee who opens the app from a ringing-call notification connects AFTER the invite: ring them now.
export async function replayRinging(user, socket) {
  const c = activeCallFor(user._id);
  if (!c || c.calleeId !== idStr(user._id) || c.status !== 'ringing') return;
  const caller = await User.findById(c.callerId);
  if (caller) socket.emit('call:incoming', { callId: c.id, conversationId: c.conversationId, video: c.video, caller: toPublic(caller) });
}
export const activeCallFor = (userId) => { const id = inCall.get(idStr(userId)); return id ? live.get(id) : null; };

export async function listHistory(me, { before, limit }) {
  const filter = { $or: [{ callerId: me._id }, { calleeId: me._id }] };
  const rows = await Call.find(before ? { $and: [filter, { _id: { $lt: before } }] } : filter).sort({ _id: -1 }).limit(limit + 1);
  const page = rows.slice(0, limit);
  const peerIds = page.map((c) => (c.callerId.equals(me._id) ? c.calleeId : c.callerId));
  const peers = new Map((await User.find({ _id: { $in: peerIds } })).map((u) => [idStr(u._id), toPublic(u)]));
  return {
    hasMore: rows.length > limit,
    calls: page.map((c, i) => ({
      id: idStr(c._id), conversationId: idStr(c.conversationId), direction: c.callerId.equals(me._id) ? 'outgoing' : 'incoming',
      video: c.video, status: c.status, createdAt: c.createdAt, answeredAt: c.answeredAt, durationSec: c.durationSec, peer: peers.get(idStr(peerIds[i])) ?? null,
    })),
  };
}

// ICE servers for the browser. With TURN_SECRET we mint short-lived per-user credentials (coturn REST auth);
// otherwise static provider credentials. Without any TURN, calls work only where direct/STUN paths exist.
export function iceServers(userId) {
  const servers = [{ urls: env.STUN_URLS.split(',').map((s) => s.trim()).filter(Boolean) }];
  const turn = env.TURN_URLS.split(',').map((s) => s.trim()).filter(Boolean);
  if (turn.length && env.TURN_SECRET) {
    const username = `${Math.floor(Date.now() / 1000) + env.TURN_TTL_SECONDS}:${idStr(userId)}`;
    servers.push({ urls: turn, username, credential: crypto.createHmac('sha1', env.TURN_SECRET).update(username).digest('base64') });
  } else if (turn.length && env.TURN_USERNAME && env.TURN_CREDENTIAL) {
    servers.push({ urls: turn, username: env.TURN_USERNAME, credential: env.TURN_CREDENTIAL });
  }
  return { iceServers: servers, ttlSeconds: env.TURN_TTL_SECONDS, relayAvailable: turn.length > 0 && !!(env.TURN_SECRET || (env.TURN_USERNAME && env.TURN_CREDENTIAL)) };
}
