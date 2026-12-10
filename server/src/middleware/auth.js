import crypto from 'node:crypto';
import { ApiError } from '../utils/ApiError.js';
import { COOKIE, clearSessionCookie, setDeviceCookie } from '../utils/cookies.js';
import { findActiveSession } from '../services/session.service.js';

// Attaches request context (ip, UA, stable device id). Identity never comes from the client body.
export function deviceContext(req, res, next) {
  let deviceId = req.cookies?.[COOKIE.device];
  if (!deviceId || !/^[A-Za-z0-9_-]{20,64}$/.test(deviceId)) {
    deviceId = crypto.randomBytes(24).toString('base64url');
    setDeviceCookie(res, deviceId);
  }
  req.ctx = { deviceId, ip: req.ip || 'unknown', userAgent: (req.get('user-agent') || '').slice(0, 300) };
  next();
}

export async function requireAuth(req, res, next) {
  try {
    const session = await findActiveSession(req.cookies?.[COOKIE.session]);
    if (!session) {
      clearSessionCookie(res);
      throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in.');
    }
    const user = session.userId;
    if (['suspended', 'deleted'].includes(user.status)) throw new ApiError(403, 'ACCOUNT_UNAVAILABLE', 'This account is unavailable.');
    req.auth = { user, session };
    next();
  } catch (err) {
    next(err);
  }
}

export function requireActiveProfile(req, res, next) {
  if (req.auth.user.status !== 'active') return next(new ApiError(403, 'PROFILE_INCOMPLETE', 'Finish setting up your profile first.'));
  next();
}
