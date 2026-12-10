import { env } from '../config/env.js';

export const COOKIE = { session: 'vaani_sid', device: 'vaani_did', csrf: 'vaani_csrf' };

const base = { secure: env.isProd, sameSite: 'lax', path: '/' };

export const setSessionCookie = (res, token, expires) =>
  res.cookie(COOKIE.session, token, { ...base, httpOnly: true, expires });

export const clearSessionCookie = (res) => res.clearCookie(COOKIE.session, { ...base, httpOnly: true });

// Stable per-browser identifier used only to recognise "new device" logins.
export const setDeviceCookie = (res, id) =>
  res.cookie(COOKIE.device, id, { ...base, httpOnly: true, maxAge: 400 * 24 * 3600 * 1000 });

// Readable by JS on purpose: double-submit CSRF token.
export const setCsrfCookie = (res, token) => res.cookie(COOKIE.csrf, token, { ...base, httpOnly: false });
