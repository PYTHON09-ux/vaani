import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { deviceContext, requireAuth } from '../middleware/auth.js';
import { otpRequestLimiter, otpVerifyLimiter } from '../middleware/rateLimit.js';
import { otpRequestBody, otpVerifyBody, profileBody, usernameQuery, objectIdParam } from '../validators.js';
import * as auth from '../controllers/auth.controller.js';
import * as users from '../controllers/users.controller.js';
import * as devices from '../controllers/devices.controller.js';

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

export default router;
