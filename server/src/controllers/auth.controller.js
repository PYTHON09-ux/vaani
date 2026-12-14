import { asyncHandler } from '../utils/asyncHandler.js';
import { ok } from '../utils/response.js';
import { startAuth, finishAuth } from '../services/auth.service.js';
import { revokeSession } from '../services/session.service.js';
import { issueCsrfToken } from '../middleware/csrf.js';
import { clearSessionCookie, setSessionCookie } from '../utils/cookies.js';
import { env } from '../config/env.js';
import { disconnectSession } from '../services/realtime.js';
import { createTicket } from '../services/socketTicket.js';
import { removeSessionSubscriptions } from '../services/push.service.js';

export const csrf = (req, res) => ok(res, { csrfToken: issueCsrfToken(req, res) });

export const requestOtp = asyncHandler(async (req, res) => {
  const c = await startAuth({ email: req.body.email, deviceId: req.ctx.deviceId });
  // Identical shape for new and existing accounts (no enumeration).
  ok(res, {
    challengeId: c.challengeId,
    expiresInSeconds: env.OTP_EXPIRY_MINUTES * 60,
    resendAvailableAt: c.resendAvailableAt,
  });
});

export const verifyOtp = asyncHandler(async (req, res) => {
  const { user, token, expiresAt } = await finishAuth({ ...req.body, ctx: req.ctx });
  setSessionCookie(res, token, expiresAt); // fresh token on every login = session rotation
  ok(res, { user: user.toSelf(), needsProfile: user.status === 'pending_profile' });
});

export const me = (req, res) => ok(res, { user: req.auth.user.toSelf() });

export const logout = asyncHandler(async (req, res) => {
  await revokeSession(req.auth.user._id, req.auth.session._id);
  disconnectSession(req.auth.session._id);
  await removeSessionSubscriptions(req.auth.session._id); // a signed-out browser must stop receiving this user's notifications
  clearSessionCookie(res);
  ok(res, { loggedOut: true });
});

export const socketTicket = (req, res) => ok(res, { ticket: createTicket(req.auth.session._id, req.auth.user._id), expiresInSeconds: 60 });
