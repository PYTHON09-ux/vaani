import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { deviceContext, requireAuth, requireActiveProfile } from '../middleware/auth.js';
import { otpRequestLimiter, otpVerifyLimiter } from '../middleware/rateLimit.js';
import { otpRequestBody, otpVerifyBody, profileBody, usernameQuery, objectIdParam } from '../validators.js';
import * as auth from '../controllers/auth.controller.js';
import * as users from '../controllers/users.controller.js';
import * as devices from '../controllers/devices.controller.js';
import * as chat from '../controllers/chat.controller.js';
import { userSearchQuery, createConversationBody, conversationIdParam, historyQuery } from '../validators.chat.js';

const router = Router();

router.get('/health', (req, res) => res.json({ success: true, data: { status: 'ok' } }));

// /api/auth
router.get('/auth/csrf', auth.csrf);
router.post('/auth/otp/request', otpRequestLimiter, deviceContext, validate(otpRequestBody), auth.requestOtp);
router.post('/auth/otp/verify', otpVerifyLimiter, deviceContext, validate(otpVerifyBody), auth.verifyOtp);
router.get('/auth/me', requireAuth, auth.me);
router.post('/auth/logout', requireAuth, auth.logout);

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

export default router;
