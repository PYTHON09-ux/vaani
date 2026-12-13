import mongoose from 'mongoose';

// Per-user state for a conversation (role in groups, unread counter, read position). Mute/archive land in later phases.
const schema = new mongoose.Schema(
  {
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ['owner', 'admin', 'member'], default: 'member' },
    mutedUntil: { type: Date, default: null }, // push notifications suppressed until then
    unreadCount: { type: Number, default: 0, min: 0 },
    lastReadAt: { type: Date, default: null },
  },
  { timestamps: true }
);

schema.index({ conversationId: 1, userId: 1 }, { unique: true });
schema.index({ userId: 1 });

export const ConversationMember = mongoose.model('ConversationMember', schema);
