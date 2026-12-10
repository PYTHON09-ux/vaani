import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    type: { type: String, enum: ['direct'], default: 'direct' }, // 'group' arrives in Phase 3
    members: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], required: true },
    // Sorted "<idA>:<idB>" so a pair of users can only ever have one direct conversation.
    directKey: { type: String, unique: true, sparse: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    lastMessage: {
      messageId: mongoose.Schema.Types.ObjectId,
      senderId: mongoose.Schema.Types.ObjectId,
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
