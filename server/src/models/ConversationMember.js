import mongoose from 'mongoose';

// Per-user state for a conversation (unread counter, read position). Mute/archive/pin land in later phases.
const schema = new mongoose.Schema(
  {
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    unreadCount: { type: Number, default: 0, min: 0 },
    lastReadAt: { type: Date, default: null },
  },
  { timestamps: true }
);

schema.index({ conversationId: 1, userId: 1 }, { unique: true });
schema.index({ userId: 1 });

export const ConversationMember = mongoose.model('ConversationMember', schema);
