import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { OTPChallenge } from '../models/OTPChallenge.js';
import { User } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';
import { sendOtpEmail } from './brevo.service.js';

const HOURLY_CAP_PER_EMAIL = 6;

export function generateOtp(length = env.OTP_LENGTH) {
  return crypto.randomInt(0, 10 ** length).toString().padStart(length, '0');
}

// Keyed hash bound to the challenge and email, so a leaked hash can't be replayed elsewhere
// and can't be brute-forced offline without the server secret.
export function hashOtp({ challengeId, email, code }) {
  return crypto.createHmac('sha256', env.OTP_HMAC_SECRET).update(`${challengeId}:${email}:${code}`).digest('hex');
}

export function safeEqualHex(a, b) {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const INVALID = () => new ApiError(400, 'INVALID_OTP', 'That code is invalid or has expired. Request a new one.');

export async function createChallenge({ email, deviceId }) {
  const now = new Date();

  const latest = await OTPChallenge.findOne({ email }).sort({ createdAt: -1 });
  if (latest && latest.resendAvailableAt > now) {
    const retryAfterSeconds = Math.ceil((latest.resendAvailableAt - now) / 1000);
    throw new ApiError(429, 'OTP_COOLDOWN', `Please wait ${retryAfterSeconds}s before requesting another code.`, { retryAfterSeconds });
  }
  const recent = await OTPChallenge.countDocuments({ email, createdAt: { $gte: new Date(now - 3600_000) } });
  if (recent >= HOURLY_CAP_PER_EMAIL) {
    throw new ApiError(429, 'OTP_RATE_LIMITED', 'Too many codes requested. Try again in an hour.');
  }

  // Purpose is decided server-side and is invisible to the caller (no account enumeration):
  // the HTTP response is identical whether or not the account exists.
  const exists = await User.exists({ email, status: { $ne: 'deleted' } });
  const purpose = exists ? 'login' : 'register';

  await OTPChallenge.updateMany({ email, consumedAt: null, invalidatedAt: null }, { invalidatedAt: now });

  const _id = new mongoose.Types.ObjectId();
  const code = generateOtp();
  const expiresAt = new Date(now.getTime() + env.OTP_EXPIRY_MINUTES * 60_000);
  const resendAvailableAt = new Date(now.getTime() + env.OTP_RESEND_COOLDOWN_SECONDS * 1000);

  await OTPChallenge.create({
    _id,
    email,
    purpose,
    codeHash: hashOtp({ challengeId: _id.toString(), email, code }),
    maxAttempts: env.OTP_MAX_ATTEMPTS,
    expiresAt,
    resendAvailableAt,
    deviceId,
  });

  try {
    await sendOtpEmail({ to: email, code, purpose });
  } catch (err) {
    await OTPChallenge.deleteOne({ _id });
    logger.error('OTP email delivery failed', { error: err.message });
    throw new ApiError(502, 'EMAIL_DELIVERY_FAILED', "We couldn't send the code. Please try again in a moment.");
  }

  return { challengeId: _id.toString(), expiresAt, resendAvailableAt };
}

// Returns { email, purpose } on success. Every failure mode returns the same error.
export async function verifyChallenge({ challengeId, code }) {
  if (!mongoose.isValidObjectId(challengeId)) throw INVALID();
  const now = new Date();

  // Atomic attempt counter: concurrent guesses can't exceed maxAttempts.
  const challenge = await OTPChallenge.findOneAndUpdate(
    {
      _id: challengeId,
      consumedAt: null,
      invalidatedAt: null,
      expiresAt: { $gt: now },
      $expr: { $lt: ['$attempts', '$maxAttempts'] },
    },
    { $inc: { attempts: 1 } },
    { new: true }
  );
  if (!challenge) throw INVALID();

  const candidate = hashOtp({ challengeId: challenge._id.toString(), email: challenge.email, code });
  if (!safeEqualHex(candidate, challenge.codeHash)) throw INVALID();

  // Single-use: only one concurrent request can flip consumedAt.
  const consumed = await OTPChallenge.findOneAndUpdate({ _id: challenge._id, consumedAt: null }, { consumedAt: now });
  if (!consumed) throw INVALID();

  return { email: challenge.email, purpose: challenge.purpose };
}
