import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { deviceContext, requireAuth, requireActiveProfile } from '../middleware/auth.js';
import { otpRequestLimiter, otpVerifyLimiter } from '../middleware/rateLimit.js';
import { otpRequestBody, otpVerifyBody, profileBody, usernameQuery, objectIdParam } from '../validators.js';
import * as auth from '../controllers/auth.controller.js';
import * as users from '../controllers/users.controller.js';
import * as devices from '../controllers/devices.controller.js';
import * as chat from '../controllers/chat.controller.js';
import * as groups from '../controllers/groups.controller.js';
import * as notif from '../controllers/notifications.controller.js';
import * as callsCtl from '../controllers/calls.controller.js';
import * as mediaCtl from '../controllers/media.controller.js';
import * as v from '../validators.chat.js';
import { userSearchQuery, createConversationBody, conversationIdParam, historyQuery } from '../validators.chat.js';

const router = Router();

router.get('/health', (req, res) => res.json({ success: true, data: { status: 'ok' } }));

// /api/auth
router.get('/auth/csrf', auth.csrf);
router.post('/auth/otp/request', otpRequestLimiter, deviceContext, validate(otpRequestBody), auth.requestOtp);
router.post('/auth/otp/verify', otpVerifyLimiter, deviceContext, validate(otpVerifyBody), auth.verifyOtp);
router.get('/auth/me', requireAuth, auth.me);
router.post('/auth/logout', requireAuth, auth.logout);
router.post('/auth/socket-ticket', requireAuth, auth.socketTicket); // for direct-to-API live connections (docs/DEPLOYMENT.md)

// /api/users
router.patch('/users/me/profile', requireAuth, validate(profileBody), users.updateProfile);
router.get('/users/username-available', requireAuth, validate(usernameQuery, 'query'), users.usernameAvailable);

// /api/devices
router.get('/devices', requireAuth, devices.list);
router.post('/devices/logout-others', requireAuth, devices.revokeOthers);
router.delete('/devices/:id', requireAuth, validate(objectIdParam, 'params'), devices.revoke);

// /api/users search, /api/conversations (messages themselves travel over Socket.IO; see docs/SOCKET_EVENTS.md)
router.get('/users/search', requireAuth, requireActiveProfile, validate(userSearchQuery, 'query'), chat.search);
router.get('/conversations', requireAuth, requireActiveProfile, chat.list);
router.post('/conversations', requireAuth, requireActiveProfile, validate(createConversationBody), chat.create);
router.get('/conversations/:id/messages', requireAuth, requireActiveProfile, validate(conversationIdParam, 'params'), validate(historyQuery, 'query'), chat.history);

const active = [requireAuth, requireActiveProfile];

// conversation details, pins, disappearing messages
router.get('/conversations/:id', ...active, validate(conversationIdParam, 'params'), groups.details);
router.get('/conversations/:id/pins', ...active, validate(conversationIdParam, 'params'), groups.pins);
router.put('/conversations/:id/disappearing', ...active, validate(conversationIdParam, 'params'), validate(v.disappearingBody), groups.disappearing);

// /api/groups
router.post('/groups', ...active, validate(v.groupCreateBody), groups.create);
router.patch('/groups/:id', ...active, validate(conversationIdParam, 'params'), validate(v.groupPatchBody), groups.update);
router.post('/groups/:id/members', ...active, validate(conversationIdParam, 'params'), validate(v.addMembersBody), groups.addMembers);
router.delete('/groups/:id/members/:userId', ...active, validate(v.groupMemberParams, 'params'), groups.removeMember);
router.put('/groups/:id/members/:userId/role', ...active, validate(v.groupMemberParams, 'params'), validate(v.roleBody), groups.setRole);
router.post('/groups/:id/leave', ...active, validate(conversationIdParam, 'params'), groups.leave);
router.post('/groups/:id/invites', ...active, validate(conversationIdParam, 'params'), validate(v.inviteBody), groups.createInvite);
router.get('/groups/:id/invites', ...active, validate(conversationIdParam, 'params'), groups.listInvites);
router.delete('/groups/:id/invites/:inviteId', ...active, validate(v.groupInviteParams, 'params'), groups.revokeInvite);
router.get('/invites/:token', ...active, validate(v.tokenParam, 'params'), groups.previewInvite);
router.post('/invites/:token/join', ...active, validate(v.tokenParam, 'params'), groups.joinInvite);

// /api/media (upload = create record + presigned PUT, then complete; download = short-lived signed GET)
router.post('/media/uploads', ...active, validate(v.uploadBody), mediaCtl.createUpload);
router.post('/media/uploads/:id/complete', ...active, validate(conversationIdParam, 'params'), mediaCtl.completeUpload);
router.get('/media/:id/url', ...active, validate(conversationIdParam, 'params'), mediaCtl.downloadUrl);

// /api/stickers
router.get('/stickers/library', ...active, mediaCtl.catalog);
router.get('/stickers/search', ...active, validate(v.stickerSearchQuery, 'query'), mediaCtl.search);
router.put('/stickers/packs/:id/install', ...active, validate(conversationIdParam, 'params'), mediaCtl.installPack);
router.delete('/stickers/packs/:id/install', ...active, validate(conversationIdParam, 'params'), mediaCtl.uninstallPack);
router.put('/stickers/:id/favorite', ...active, validate(conversationIdParam, 'params'), mediaCtl.favorite);
router.delete('/stickers/:id/favorite', ...active, validate(conversationIdParam, 'params'), mediaCtl.unfavorite);
router.get('/stickers/:id/image', ...active, validate(conversationIdParam, 'params'), mediaCtl.image);

// /api/calls
router.get('/calls', ...active, validate(v.callHistoryQuery, 'query'), callsCtl.history);
router.get('/calls/ice-servers', ...active, callsCtl.ice);

// /api/notifications, mute, HTTP send, call decline
router.get('/notifications/config', ...active, notif.config);
router.get('/notifications/settings', ...active, notif.getSettings);
router.put('/notifications/settings', ...active, validate(v.notificationSettingsBody), notif.putSettings);
router.post('/notifications/subscriptions', ...active, validate(v.pushSubscriptionBody), notif.subscribe);
router.delete('/notifications/subscriptions', ...active, validate(v.pushRemoveBody), notif.unsubscribe);
router.post('/notifications/test', ...active, notif.test);
router.get('/notifications/preview', ...active, validate(v.previewQuery, 'query'), notif.preview);
router.put('/conversations/:id/mute', ...active, validate(conversationIdParam, 'params'), validate(v.muteBody), notif.mute);
router.post('/conversations/:id/messages', ...active, validate(conversationIdParam, 'params'), notif.sendHttp);
router.post('/calls/:id/decline', ...active, validate(conversationIdParam, 'params'), notif.declineHttp);

export default router;
