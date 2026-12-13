import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    enabled: { type: Boolean, default: true },
    messages: { type: Boolean, default: true }, // 1:1 chats
    groups: { type: Boolean, default: true }, // group chats (mentions still notify)
    calls: { type: Boolean, default: true }, // incoming + missed calls
    // What a notification may reveal. Default is the most private option.
    preview: { type: String, enum: ['full', 'sender', 'generic', 'none'], default: 'generic' },
  },
  { timestamps: true }
);

export const NotificationSettings = mongoose.model('NotificationSettings', schema);
export const DEFAULT_SETTINGS = { enabled: true, messages: true, groups: true, calls: true, preview: 'generic' };
