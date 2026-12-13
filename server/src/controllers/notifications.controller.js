import { asyncHandler } from '../utils/asyncHandler.js';
import { ok } from '../utils/response.js';
import { env } from '../config/env.js';
import * as push from '../services/push.service.js';
import { setMuted } from '../services/conversation.service.js';
import { sendMessage } from '../services/message.service.js';
import { rejectCall } from '../services/call.service.js';
import { emitToUsers, userRoom, getIo } from '../services/realtime.js';
import { sendPayload } from '../validators.chat.js';

export const config = (req, res) => ok(res, { pushAvailable: push.pushAvailable(), vapidPublicKey: push.pushConfigured() ? env.VAPID_PUBLIC_KEY : null });
export const getSettings = asyncHandler(async (req, res) => { const { enabled, messages, groups, calls, preview } = await push.getSettings(req.auth.user._id); ok(res, { settings: { enabled, messages, groups, calls, preview } }); });
export const putSettings = asyncHandler(async (req, res) => { const { enabled, messages, groups, calls, preview } = await push.updateSettings(req.auth.user._id, req.body); ok(res, { settings: { enabled, messages, groups, calls, preview } }); });
export const subscribe = asyncHandler(async (req, res) => { await push.saveSubscription(req.auth.user, req.auth.session, req.body, (req.get('user-agent') || '').slice(0, 300)); ok(res, { subscribed: true }, 201); });
export const unsubscribe = asyncHandler(async (req, res) => { await push.removeSubscription(req.auth.user._id, req.body.endpoint); ok(res, { subscribed: false }); });
export const test = asyncHandler(async (req, res) => ok(res, { delivered: await push.sendToUser(req.auth.user._id, { kind: 'test' }, { ttl: 60 }) }));
export const preview = asyncHandler(async (req, res) => { res.set('Cache-Control', 'no-store'); ok(res, await push.buildPreview(req.auth.user, req.query)); });
export const mute = asyncHandler(async (req, res) => ok(res, { conversation: await setMuted(req.auth.user, req.params.id, req.body.duration) }));

// HTTP twin of `message:send` so queued messages can still be delivered when the socket is down but the network is up.
export const sendHttp = asyncHandler(async (req, res) => {
  const body = sendPayload.parse({ ...req.body, conversationId: req.params.id });
  const { message, duplicate } = await sendMessage(req.auth.user, body);
  ok(res, { message, duplicate }, duplicate ? 200 : 201);
});

// Decline from the notification action button (the app may not be open).
export const declineHttp = asyncHandler(async (req, res) => {
  await rejectCall(req.auth.user, { callId: req.params.id });
  getIo()?.in(userRoom(req.auth.user._id)).emit('call:handled', { callId: req.params.id, outcome: 'declined' });
  ok(res, {});
});
