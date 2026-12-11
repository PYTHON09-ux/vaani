import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    type: { type: String, enum: ['direct', 'group'], default: 'direct' },
    members: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], required: true },
    // Sorted "<idA>:<idB>" so a pair of users can only ever have one direct conversation.
    directKey: { type: String, unique: true, sparse: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },

    // Group-only
    name: { type: String, trim: true, maxlength: 60 },
    description: { type: String, trim: true, maxlength: 500, default: '' },
    avatarId: { type: mongoose.Schema.Types.ObjectId, ref: 'Attachment', default: null },
    settings: {
      membersCanAddMembers: { type: Boolean, default: false },
      membersCanEditInfo: { type: Boolean, default: false },
      membersCanPin: { type: Boolean, default: true },
      announcementOnly: { type: Boolean, default: false }, // only admins may send
    },

    // Applies to messages sent AFTER the change (each message snapshots its own expiresAt).
    disappearingSeconds: { type: Number, default: 0 },

    lastMessage: {
      messageId: mongoose.Schema.Types.ObjectId,
      senderId: mongoose.Schema.Types.ObjectId,
      senderName: String,
      kind: String, // text | image | video | audio | voice | document | file | sticker | system
      text: String, // short preview only
      deleted: { type: Boolean, default: false },
      at: Date,
    },
    lastMessageAt: { type: Date, default: null },
  },
  { timestamps: true }
);

schema.index({ members: 1, lastMessageAt: -1 });

export const directKeyFor = (a, b) => [a.toString(), b.toString()].sort().join(':');
export const Conversation = mongoose.model('Conversation', schema);
