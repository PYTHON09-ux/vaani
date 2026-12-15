import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true },
    senderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    // Client-generated id: makes sends idempotent (retries/offline queue never duplicate).
    clientId: { type: String, required: true, maxlength: 64 },
    type: { type: String, enum: ['text', 'media', 'sticker', 'system'], default: 'text' },
    text: { type: String, default: '', maxlength: 4000 }, // body, or caption when attachments exist
    attachments: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Attachment' }],
    stickerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Sticker', default: null },
    system: { kind: String, actorId: mongoose.Schema.Types.ObjectId, actorName: String, targets: [{ id: mongoose.Schema.Types.ObjectId, name: String, _id: false }], data: mongoose.Schema.Types.Mixed },
    replyTo: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', default: null },
    editedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },

    // Receipts for direct AND group chats. `recipients` is snapshotted at send time.
    recipients: [{ type: mongoose.Schema.Types.ObjectId }],
    deliveredTo: [{ type: mongoose.Schema.Types.ObjectId }],
    readBy: [{ type: mongoose.Schema.Types.ObjectId }],

    pinnedAt: { type: Date, default: null },
    pinnedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
    expiresAt: { type: Date, default: null }, // disappearing messages
  },
  { timestamps: true }
);

schema.index({ conversationId: 1, _id: -1 }); // history pagination
schema.index({ senderId: 1, clientId: 1 }, { unique: true }); // idempotent send
schema.index({ recipients: 1, readBy: 1 }); // unread recount
schema.index({ conversationId: 1, pinnedAt: -1 }, { sparse: true });
schema.index({ expiresAt: 1 }, { sparse: true }); // expiry sweeper

export const Message = mongoose.model('Message', schema);
