import mongoose from 'mongoose';

// In Phase 1 a "device" is a session row labelled with browser/OS and a stable device cookie id.
// A separate Device collection arrives with E2EE (device key bundles), see docs/ARCHITECTURE.md.
const schema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    tokenHash: { type: String, required: true, unique: true }, // SHA-256 of the opaque cookie token
    deviceId: { type: String, required: true },
    deviceLabel: { type: String, required: true },
    browser: String,
    os: String,
    ip: String,
    lastActiveAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

schema.index({ userId: 1, deviceId: 1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Session = mongoose.model('Session', schema);
