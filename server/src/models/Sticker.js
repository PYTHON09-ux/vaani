import mongoose from 'mongoose';

const packSchema = new mongoose.Schema(
  { slug: { type: String, required: true, unique: true }, name: { type: String, required: true }, category: { type: String, required: true }, builtIn: { type: Boolean, default: true }, order: { type: Number, default: 0 } },
  { timestamps: true }
);

const stickerSchema = new mongoose.Schema(
  {
    packId: { type: mongoose.Schema.Types.ObjectId, ref: 'StickerPack', required: true, index: true },
    slug: { type: String, required: true },
    label: { type: String, required: true },
    emoji: { type: String, required: true },
    keywords: [String],
    svg: { type: String, required: true }, // server-generated artwork, served as an <img>-only SVG with a locked-down CSP
  },
  { timestamps: true }
);
stickerSchema.index({ packId: 1, slug: 1 }, { unique: true });

const librarySchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    installedPackIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'StickerPack' }],
    favorites: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Sticker' }],
    recents: [{ stickerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Sticker' }, at: Date, _id: false }],
  },
  { timestamps: true }
);

export const StickerPack = mongoose.model('StickerPack', packSchema);
export const Sticker = mongoose.model('Sticker', stickerSchema);
export const UserStickerLibrary = mongoose.model('UserStickerLibrary', librarySchema);
