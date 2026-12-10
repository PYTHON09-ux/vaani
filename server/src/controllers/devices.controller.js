import { asyncHandler } from '../utils/asyncHandler.js';
import { ok } from '../utils/response.js';
import { ApiError } from '../utils/ApiError.js';
import { listSessions, revokeSession, revokeOtherSessions } from '../services/session.service.js';
import { maskIp } from '../utils/userAgent.js';

export const list = asyncHandler(async (req, res) => {
  const sessions = await listSessions(req.auth.user._id);
  ok(res, {
    devices: sessions.map((s) => ({
      id: s._id.toString(),
      label: s.deviceLabel,
      browser: s.browser,
      os: s.os,
      ip: maskIp(s.ip),
      lastActiveAt: s.lastActiveAt,
      signedInAt: s.createdAt,
      current: s._id.equals(req.auth.session._id),
    })),
  });
});

export const revoke = asyncHandler(async (req, res) => {
  if (req.params.id === req.auth.session._id.toString()) {
    throw new ApiError(400, 'CURRENT_SESSION', 'Use Sign out to end this device\'s session.');
  }
  const revoked = await revokeSession(req.auth.user._id, req.params.id);
  if (!revoked) throw new ApiError(404, 'NOT_FOUND', 'Device not found.');
  ok(res, { revoked: true });
});

export const revokeOthers = asyncHandler(async (req, res) => {
  const r = await revokeOtherSessions(req.auth.user._id, req.auth.session._id);
  ok(res, { revokedCount: r.modifiedCount });
});
