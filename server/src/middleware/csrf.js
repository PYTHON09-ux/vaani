import crypto from 'node:crypto';
import { ApiError } from '../utils/ApiError.js';
import { COOKIE, setCsrfCookie } from '../utils/cookies.js';

// Double-submit cookie: the token cookie must match the X-CSRF-Token header on state-changing requests.
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

export function issueCsrfToken(req, res) {
  let token = req.cookies?.[COOKIE.csrf];
  if (!token || token.length < 32) {
    token = crypto.randomBytes(32).toString('base64url');
    setCsrfCookie(res, token);
  }
  return token;
}

export function csrfProtection(req, res, next) {
  if (SAFE.has(req.method)) return next();
  const cookie = req.cookies?.[COOKIE.csrf];
  const header = req.get('x-csrf-token');
  const a = Buffer.from(cookie || '');
  const b = Buffer.from(header || '');
  if (!cookie || !header || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return next(new ApiError(403, 'CSRF_INVALID', 'Security check failed. Refresh and try again.'));
  }
  next();
}
