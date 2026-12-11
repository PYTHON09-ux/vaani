import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    purpose: { type: String, enum: ['message', 'avatar'], default: 'message' },
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', default: null },
    messageId: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', default: null },
    kind: { type: String, enum: ['image', 'video', 'audio', 'document', 'file'], required: true },
    avatarFor: { type: String, enum: ['user', 'group', null], default: null }, // which kind of avatar this image is
    voice: { type: Boolean, default: false },
    mimeType: { type: String, required: true },
    name: { type: String, required: true, maxlength: 120 },
    size: { type: Number, required: true },
    storageKey: { type: String, required: true, unique: true },
    status: { type: String, enum: ['pending', 'ready'], default: 'pending' },
    durationMs: { type: Number, default: null },
    waveform: { type: [Number], default: undefined },
  },
  { timestamps: true }
);

schema.index({ conversationId: 1, createdAt: -1 });
schema.index({ messageId: 1 });
schema.index({ status: 1, createdAt: 1 }); // sweeper: abandoned uploads

export const Attachment = mongoose.model('Attachment', schema);
