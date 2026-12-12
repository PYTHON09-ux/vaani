import mongoose from 'mongoose';

// One-to-one calls. Group calls (SFU/LiveKit) will add a CallParticipant collection.
const schema = new mongoose.Schema(
  {
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true },
    callerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    calleeId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    video: { type: Boolean, default: false },
    status: { type: String, enum: ['ringing', 'active', 'ended', 'missed', 'declined', 'busy', 'failed'], default: 'ringing' },
    endReason: { type: String, default: null },
    answeredAt: { type: Date, default: null },
    endedAt: { type: Date, default: null },
    durationSec: { type: Number, default: 0 },
  },
  { timestamps: true }
);
schema.index({ callerId: 1, _id: -1 });
schema.index({ calleeId: 1, _id: -1 });

export const Call = mongoose.model('Call', schema);
