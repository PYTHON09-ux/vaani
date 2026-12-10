import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    messageId: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', required: true },
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    emoji: { type: String, required: true, maxlength: 16 },
  },
  { timestamps: true }
);

schema.index({ messageId: 1, userId: 1 }, { unique: true }); // one reaction per user per message
schema.index({ conversationId: 1 });

export const MessageReaction = mongoose.model('MessageReaction', schema);
