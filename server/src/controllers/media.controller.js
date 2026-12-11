import { asyncHandler } from '../utils/asyncHandler.js';
import { ok } from '../utils/response.js';
import * as media from '../services/media.service.js';
import * as stickers from '../services/sticker.service.js';

export const createUpload = asyncHandler(async (req, res) => ok(res, await media.createUpload(req.auth.user, req.body), 201));
export const completeUpload = asyncHandler(async (req, res) => ok(res, { attachment: await media.completeUpload(req.auth.user, req.params.id) }));
export const downloadUrl = asyncHandler(async (req, res) => ok(res, await media.getDownloadUrl(req.auth.user, req.params.id)));

export const catalog = asyncHandler(async (req, res) => ok(res, await stickers.getCatalog(req.auth.user._id)));
export const installPack = asyncHandler(async (req, res) => { await stickers.setPackInstalled(req.auth.user._id, req.params.id, true); ok(res, {}); });
export const uninstallPack = asyncHandler(async (req, res) => { await stickers.setPackInstalled(req.auth.user._id, req.params.id, false); ok(res, {}); });
export const favorite = asyncHandler(async (req, res) => { await stickers.setFavorite(req.auth.user._id, req.params.id, true); ok(res, {}); });
export const unfavorite = asyncHandler(async (req, res) => { await stickers.setFavorite(req.auth.user._id, req.params.id, false); ok(res, {}); });
export const search = asyncHandler(async (req, res) => ok(res, { stickers: await stickers.searchStickers(req.query.q) }));
export const image = asyncHandler(async (req, res) => {
  const svg = await stickers.getStickerSvg(req.params.id);
  res.set({ 'Content-Type': 'image/svg+xml', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Cache-Control': 'private, max-age=86400' }).send(svg);
});
