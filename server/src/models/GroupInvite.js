import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true, index: true },
    tokenHash: { type: String, required: true, unique: true }, // the raw token is shown once at creation
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    uses: { type: Number, default: 0 },
  },
  { timestamps: true }
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 7 * 86400 }); // cleanup only; expiry enforced in code

export const GroupInvite = mongoose.model('GroupInvite', schema);
