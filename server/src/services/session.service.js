import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { Session } from '../models/Session.js';
import { parseUserAgent } from '../utils/userAgent.js';

export const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

export async function createSession({ userId, deviceId, ip, userAgent }) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + env.SESSION_TTL_DAYS * 24 * 3600_000);
  const ua = parseUserAgent(userAgent);
  const session = await Session.create({
    userId,
    tokenHash: hashToken(token),
    deviceId,
    deviceLabel: ua.label,
    browser: ua.browser,
    os: ua.os,
    ip,
    expiresAt,
  });
  return { token, expiresAt, session };
}

export async function findActiveSession(token) {
  if (!token || typeof token !== 'string' || token.length > 128) return null;
  const session = await Session.findOne({ tokenHash: hashToken(token), revokedAt: null, expiresAt: { $gt: new Date() } }).populate('userId');
  if (!session || !session.userId) return null;
  // Throttle writes: update last-active at most once a minute.
  if (Date.now() - session.lastActiveAt.getTime() > 60_000) {
    Session.updateOne({ _id: session._id }, { lastActiveAt: new Date() }).catch(() => {});
  }
  return session;
}

export const listSessions = (userId) =>
  Session.find({ userId, revokedAt: null, expiresAt: { $gt: new Date() } }).sort({ lastActiveAt: -1 });

export const revokeSession = (userId, sessionId) =>
  Session.findOneAndUpdate({ _id: sessionId, userId, revokedAt: null }, { revokedAt: new Date() });

export const revokeOtherSessions = (userId, keepSessionId) =>
  Session.updateMany({ userId, revokedAt: null, _id: { $ne: keepSessionId } }, { revokedAt: new Date() });

export const hasSeenDevice = (userId, deviceId) => Session.exists({ userId, deviceId });
