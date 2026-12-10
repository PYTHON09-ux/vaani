import { User } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';
import { createChallenge, verifyChallenge } from './otp.service.js';
import { createSession, hasSeenDevice } from './session.service.js';
import { sendNewDeviceEmail } from './brevo.service.js';
import { parseUserAgent } from '../utils/userAgent.js';

export const startAuth = ({ email, deviceId }) => createChallenge({ email, deviceId });

export async function finishAuth({ challengeId, code, ctx }) {
  const { email, purpose } = await verifyChallenge({ challengeId, code });

  let user = await User.findOne({ email });
  if (user && ['suspended', 'deleted'].includes(user.status)) {
    throw new ApiError(403, 'ACCOUNT_UNAVAILABLE', 'This account is unavailable.');
  }
  const isNewUser = !user;
  if (!user) {
    user = await User.create({ email, emailVerifiedAt: new Date() });
  }

  // Detect new-device login BEFORE creating the session row for this device.
  const knownDevice = isNewUser ? true : await hasSeenDevice(user._id, ctx.deviceId);

  const { token, expiresAt, session } = await createSession({
    userId: user._id,
    deviceId: ctx.deviceId,
    ip: ctx.ip,
    userAgent: ctx.userAgent,
  });

  if (!knownDevice) {
    sendNewDeviceEmail({
      to: user.email,
      deviceLabel: parseUserAgent(ctx.userAgent).label,
      ip: ctx.ip,
      when: new Date(),
    }).catch((err) => logger.warn('New-device email failed', { error: err.message }));
  }

  return { user, token, expiresAt, session, purpose };
}
