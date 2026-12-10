import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    email: { type: String, required: true, lowercase: true, index: true },
    purpose: { type: String, enum: ['register', 'login'], required: true },
    codeHash: { type: String, required: true }, // HMAC-SHA256, never the plaintext code
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, required: true },
    expiresAt: { type: Date, required: true },
    resendAvailableAt: { type: Date, required: true },
    consumedAt: { type: Date, default: null },
    invalidatedAt: { type: Date, default: null },
    deviceId: { type: String, default: null },
  },
  { timestamps: true }
);

schema.index({ email: 1, createdAt: -1 });
// TTL cleanup only; expiry is ALSO enforced in application logic because TTL sweeps run ~every 60s.
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 3600 });

export const OTPChallenge = mongoose.model('OTPChallenge', schema);
