import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true },
    senderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    // Client-generated id: makes sends idempotent (retries/offline queue never duplicate).
    clientId: { type: String, required: true, maxlength: 64 },
    type: { type: String, enum: ['text'], default: 'text' },
    text: { type: String, default: '', maxlength: 4000 },
    replyTo: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', default: null },
    editedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
    // Direct chats only. Groups (Phase 3) need per-recipient receipts; migration noted in docs.
    deliveredAt: { type: Date, default: null },
    readAt: { type: Date, default: null },
  },
  { timestamps: true }
);

schema.index({ conversationId: 1, _id: -1 }); // history pagination
schema.index({ senderId: 1, clientId: 1 }, { unique: true }); // idempotent send
schema.index({ conversationId: 1, senderId: 1, readAt: 1 }); // unread recount

export const Message = mongoose.model('Message', schema);
