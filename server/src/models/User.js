import mongoose from 'mongoose';

const userSchema = new mongoose.Schema(
  {
    // Internal immutable identifier is `_id`. Email is private and never exposed to other users.
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, immutable: false },
    emailVerifiedAt: { type: Date, required: true },
    // Public handle. Sparse so users who haven't finished setup don't collide on null.
    username: { type: String, unique: true, sparse: true, lowercase: true, trim: true, minlength: 3, maxlength: 24 },
    displayName: { type: String, trim: true, maxlength: 50 },
    about: { type: String, trim: true, maxlength: 140, default: '' },
    avatarId: { type: mongoose.Schema.Types.ObjectId, ref: 'Attachment', default: null },
    lastSeenAt: { type: Date, default: null },
    status: { type: String, enum: ['pending_profile', 'active', 'suspended', 'deleted'], default: 'pending_profile', index: true },
  },
  { timestamps: true }
);

userSchema.methods.toSelf = function toSelf() {
  return {
    id: this._id.toString(),
    email: this.email,
    username: this.username ?? null,
    displayName: this.displayName ?? null,
    about: this.about,
    avatarId: this.avatarId ? this.avatarId.toString() : null,
    status: this.status,
    createdAt: this.createdAt,
  };
};

export const User = mongoose.model('User', userSchema);

// What OTHER users may see. Never includes email. Presence fields are added by the caller
// after privacy checks (privacy settings are enforced here in Phase 6).
export const toPublic = (u) => ({
  id: u._id.toString(),
  username: u.username,
  displayName: u.displayName,
  about: u.about,
  avatarId: u.avatarId ? u.avatarId.toString() : null,
});
