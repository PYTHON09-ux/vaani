import { Sticker, StickerPack, UserStickerLibrary } from '../models/Sticker.js';
import { ApiError } from '../utils/ApiError.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Original, programmatically generated artwork (no third-party IP). Served only through <img> with a locked-down CSP.
const art = ({ emoji, label, bg, fg }) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256" role="img" aria-label="${esc(label)}">` +
  `<rect x="8" y="8" width="240" height="240" rx="56" fill="${bg}"/>` +
  `<text x="128" y="118" font-size="108" text-anchor="middle" dominant-baseline="central" font-family="'Segoe UI Emoji','Apple Color Emoji','Noto Color Emoji',sans-serif">${emoji}</text>` +
  `<text x="128" y="212" font-size="26" font-weight="700" text-anchor="middle" fill="${fg}" font-family="system-ui,'Segoe UI',sans-serif">${esc(label)}</text></svg>`;

const PACKS = [
  { slug: 'everyday', name: 'Everyday', category: 'Reactions', order: 1, stickers: [
    ['thumbs-up', 'Sounds good', '👍', '#e3ecff', '#1f3a8a', 'yes ok agree'], ['thanks', 'Thank you', '🙏', '#fff3d6', '#7a4b00', 'thanks grateful'],
    ['lol', 'Haha', '😂', '#ffe9ef', '#8a1f45', 'laugh funny'], ['love', 'Love it', '❤️', '#ffe3e3', '#8a1f1f', 'heart like'],
    ['wow', 'Wow', '😮', '#e8f7ff', '#0b5775', 'surprise shock'], ['sad', 'Feeling low', '😢', '#e6e9f5', '#33407a', 'cry upset'],
    ['party', 'Party time', '🎉', '#f3e8ff', '#5b21b6', 'celebrate congrats'], ['ok', 'All good', '👌', '#e5f7ea', '#17622f', 'fine okay'],
    ['fire', 'On fire', '🔥', '#fff0e0', '#9a3d00', 'hot lit'], ['think', 'Hmm', '🤔', '#f0f0f5', '#3d3d55', 'thinking confused'],
  ] },
  { slug: 'desi', name: 'Desi vibes', category: 'India', order: 2, stickers: [
    ['chai', 'Chai time', '☕', '#fff0dc', '#7a3e00', 'tea break'], ['namaste', 'Namaste', '🙏', '#fff6d6', '#6b4e00', 'greeting hello'],
    ['cricket', 'Howzat', '🏏', '#e5f3ff', '#0b4a7a', 'sport match'], ['samosa', 'Samosa?', '🥟', '#fdeedd', '#8a4a00', 'food snack'],
    ['congrats', 'Mubarak ho', '🎊', '#f6e9ff', '#6b21a8', 'congratulations'], ['morning', 'Good morning', '🌅', '#fff1e0', '#9a4b00', 'subah gm'],
    ['diwali', 'Happy Diwali', '🪔', '#fff0cf', '#8a5a00', 'festival lights'], ['kite', 'Patang', '🪁', '#e6f6ff', '#0b5c80', 'uttarayan makar sankranti'],
    ['auto', 'Auto aa gaya', '🛺', '#fff7cf', '#6b5a00', 'rickshaw ride'], ['monsoon', 'Baarish', '🌧️', '#e5eefc', '#27447a', 'rain'],
  ] },
];

export async function seedStickers() {
  for (const p of PACKS) {
    const pack = await StickerPack.findOneAndUpdate({ slug: p.slug }, { $set: { name: p.name, category: p.category, order: p.order, builtIn: true } }, { upsert: true, new: true });
    for (const [slug, label, emoji, bg, fg, kw] of p.stickers) {
      await Sticker.updateOne({ packId: pack._id, slug }, { $set: { label, emoji, keywords: kw.split(' '), svg: art({ emoji, label, bg, fg }) } }, { upsert: true });
    }
  }
}

async function getLibrary(userId) {
  let lib = await UserStickerLibrary.findOne({ userId });
  if (!lib) {
    const packs = await StickerPack.find({ builtIn: true }).select('_id');
    try { lib = await UserStickerLibrary.create({ userId, installedPackIds: packs.map((p) => p._id) }); } catch (e) { if (e?.code !== 11000) throw e; lib = await UserStickerLibrary.findOne({ userId }); }
  }
  return lib;
}

export async function getCatalog(userId) {
  const [lib, packs, stickers] = await Promise.all([getLibrary(userId), StickerPack.find().sort({ order: 1 }), Sticker.find().select('-svg').sort({ _id: 1 })]);
  const installed = new Set(lib.installedPackIds.map(String));
  const by = new Map();
  for (const s of stickers) { const k = s.packId.toString(); if (!by.has(k)) by.set(k, []); by.get(k).push({ id: s._id.toString(), label: s.label, emoji: s.emoji, keywords: s.keywords }); }
  return {
    packs: packs.map((p) => ({ id: p._id.toString(), name: p.name, category: p.category, installed: installed.has(p._id.toString()), stickers: by.get(p._id.toString()) ?? [] })),
    favorites: lib.favorites.map(String),
    recents: lib.recents.map((r) => r.stickerId.toString()),
  };
}

export async function setPackInstalled(userId, packId, installed) {
  if (!(await StickerPack.exists({ _id: packId }))) throw new ApiError(404, 'NOT_FOUND', 'Sticker pack not found.');
  await getLibrary(userId);
  await UserStickerLibrary.updateOne({ userId }, installed ? { $addToSet: { installedPackIds: packId } } : { $pull: { installedPackIds: packId } });
}

export async function setFavorite(userId, stickerId, favorite) {
  if (!(await Sticker.exists({ _id: stickerId }))) throw new ApiError(404, 'NOT_FOUND', 'Sticker not found.');
  await getLibrary(userId);
  await UserStickerLibrary.updateOne({ userId }, favorite ? { $addToSet: { favorites: stickerId } } : { $pull: { favorites: stickerId } });
}

export async function recordRecent(userId, stickerId) {
  const lib = await getLibrary(userId);
  // Small list (24): rebuilt in code, which also avoids relying on $pull-by-subdocument semantics.
  const recents = [{ stickerId, at: new Date() }, ...lib.recents.filter((r) => !r.stickerId.equals(stickerId))].slice(0, 24);
  await UserStickerLibrary.updateOne({ userId }, { recents });
}

export async function searchStickers(q) {
  const needle = q.toLowerCase();
  const all = await Sticker.find().select('-svg');
  return all
    .filter((s) => s.label.toLowerCase().includes(needle) || s.keywords.some((k) => k.includes(needle)))
    .slice(0, 40)
    .map((s) => ({ id: s._id.toString(), label: s.label, emoji: s.emoji }));
}

export async function getStickerSvg(id) {
  const s = await Sticker.findById(id).select('svg');
  if (!s) throw new ApiError(404, 'NOT_FOUND', 'Sticker not found.');
  return s.svg;
}
