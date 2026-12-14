import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { Session } from '../models/Session.js';

// Direct-connect mode: the browser may connect to the API's own domain for live updates (bypassing the frontend
// proxy), where the first-party session cookie is not sent. It authenticates with a short-lived, single-use ticket
// that it obtains through the normal authenticated API call. A ticket is bound to one session: revoking the
// session (sign-out, device removal) invalidates it, and it is useless after 60 seconds or after first use.
const key = crypto.createHmac('sha256', env.OTP_HMAC_SECRET).update('socket-ticket').digest();
const used = new Map(); // nonce -> expiry (single process; fine for one instance, use Redis when scaling out)

const sign = (body) => crypto.createHmac('sha256', key).update(body).digest('base64url');

export function createTicket(sessionId, userId, ttlMs = 60_000) {
  const body = Buffer.from(JSON.stringify({ s: sessionId.toString(), u: userId.toString(), n: crypto.randomBytes(12).toString('base64url'), exp: Date.now() + ttlMs })).toString('base64url');
  return `${body}.${sign(body)}`;
}

// Returns the live session (with user) or null. Consumes the ticket.
export async function redeemTicket(ticket) {
  if (typeof ticket !== 'string' || ticket.length > 400) return null;
  const [body, sig] = ticket.split('.');
  if (!body || !sig) return null;
  const expected = Buffer.from(sign(body)), given = Buffer.from(sig);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  let claims;
  try { claims = JSON.parse(Buffer.from(body, 'base64url').toString()); } catch { return null; }
  const now = Date.now();
  if (!(claims.exp > now) || used.has(claims.n)) return null;
  used.set(claims.n, claims.exp);
  for (const [n, exp] of used) if (exp < now) used.delete(n); // forget expired nonces
  const session = await Session.findOne({ _id: claims.s, userId: claims.u, revokedAt: null, expiresAt: { $gt: new Date() } }).populate('userId');
  return session?.userId ? session : null;
}
