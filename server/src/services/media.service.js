import crypto from 'node:crypto';
import { Attachment } from '../models/Attachment.js';
import { User } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';
import { matchesMime } from '../utils/sniff.js';
import { env } from '../config/env.js';
import { DENY_EXTENSIONS, INLINE_KINDS, MAX_VOICE_MS, MIME_KIND, limitFor } from '../config/media.js';
import { getStorage } from './storage/index.js';
import { requireMember } from './membership.js';
import { assert, can } from './permissions.js';

const cleanName = (n) => n.replace(/[\u0000-\u001f\u007f/\\]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120) || 'file';
const extOf = (n) => (n.includes('.') ? n.split('.').pop().toLowerCase() : '');

export function classify(filename, mimeType) {
  const mime = mimeType.toLowerCase().split(';')[0].trim(); // strip codecs parameter, e.g. audio/webm;codecs=opus
  if (DENY_EXTENSIONS.has(extOf(filename))) throw new ApiError(400, 'FILE_TYPE_BLOCKED', 'This type of file cannot be shared.');
  const kind = MIME_KIND[mime];
  // Unknown types are allowed only as opaque downloads (never rendered inline).
  return kind ? { kind, mime } : { kind: 'file', mime: 'application/octet-stream' };
}

export const serializeAttachment = (a) => ({
  id: a._id.toString(), kind: a.kind, voice: a.voice, mimeType: a.mimeType, name: a.name, size: a.size,
  durationMs: a.durationMs ?? null, waveform: a.waveform ?? null,
});

export async function createUpload(me, p) {
  const { kind, mime } = classify(p.filename, p.mimeType);
  let conversationId = null;
  let avatarFor = null;

  if (p.purpose === 'avatar') {
    if (kind !== 'image') throw new ApiError(400, 'AVATAR_NOT_IMAGE', 'Profile and group photos must be images.');
    if (p.size > limitFor('avatar')) throw new ApiError(400, 'FILE_TOO_LARGE', `Photos can be up to ${Math.round(limitFor('avatar') / 1048576)} MB.`);
    avatarFor = p.conversationId ? 'group' : p.avatarFor ?? 'user';
    if (p.conversationId) { // group photo
      const { convo, role } = await requireMember(me._id, p.conversationId);
      assert(can.editInfo(convo, role), 'Only admins can change the group photo.');
      conversationId = convo._id;
    }
  } else {
    if (!p.conversationId) throw new ApiError(400, 'VALIDATION_ERROR', 'conversationId is required.');
    const { convo, role } = await requireMember(me._id, p.conversationId);
    assert(can.send(convo, role), 'Only admins can send messages in this group.');
    conversationId = convo._id;
    if (p.size > limitFor(kind)) throw new ApiError(400, 'FILE_TOO_LARGE', `That file is too large (limit ${Math.round(limitFor(kind) / 1048576)} MB).`);
  }
  if (p.voice && kind !== 'audio') throw new ApiError(400, 'VALIDATION_ERROR', 'Voice notes must be audio.');
  if (p.voice && (p.durationMs ?? 0) > MAX_VOICE_MS) throw new ApiError(400, 'VOICE_TOO_LONG', 'Voice notes can be up to 15 minutes.');

  const storageKey = `${p.purpose}/${me._id}/${crypto.randomUUID()}`; // no user-controlled text in the key
  const att = await Attachment.create({
    ownerId: me._id, purpose: p.purpose, avatarFor, conversationId, kind, voice: !!p.voice, mimeType: mime, name: cleanName(p.filename),
    size: p.size, storageKey, durationMs: p.voice ? p.durationMs ?? null : null, waveform: p.voice ? p.waveform : undefined,
  });
  const storage = await getStorage();
  const upload = await storage.createUploadTarget({ key: storageKey, mimeType: mime, size: p.size });
  return { attachment: serializeAttachment(att), upload };
}

// Called after the client has PUT the bytes. Verifies what actually landed in storage.
export async function completeUpload(me, id) {
  const att = await Attachment.findOne({ _id: id, ownerId: me._id });
  if (!att) throw new ApiError(404, 'NOT_FOUND', 'Upload not found.');
  if (att.status === 'ready') return serializeAttachment(att);

  const storage = await getStorage();
  const reject = async (message) => {
    await storage.remove(att.storageKey).catch(() => {});
    await Attachment.deleteOne({ _id: att._id });
    throw new ApiError(400, 'UPLOAD_INVALID', message);
  };
  const stat = await storage.stat(att.storageKey);
  if (!stat) throw new ApiError(400, 'UPLOAD_MISSING', 'The file was not uploaded.');
  if (stat.size !== att.size) return reject('The uploaded file size did not match.');
  const head = await storage.readHead(att.storageKey, 512);
  if (!matchesMime(att.mimeType, head)) return reject("The file's contents don't match its type.");

  att.status = 'ready';
  await att.save();
  if (att.purpose === 'avatar' && att.avatarFor === 'user') await User.updateOne({ _id: me._id }, { avatarId: att._id }); // profile photo goes live
  return serializeAttachment(att);
}

export async function getDownloadUrl(me, id) {
  const att = await Attachment.findOne({ _id: id, status: 'ready' });
  if (!att) throw new ApiError(404, 'NOT_FOUND', 'File not found.');
  // Profile/group photos are visible to any signed-in user (privacy visibility controls arrive in Phase 6).
  if (att.purpose !== 'avatar') {
    if (!att.conversationId) throw new ApiError(404, 'NOT_FOUND', 'File not found.');
    await requireMember(me._id, att.conversationId); // 404 for non-members; never reveals existence
  }
  const storage = await getStorage();
  const inline = INLINE_KINDS.has(att.kind);
  const url = await storage.createDownloadUrl({ key: att.storageKey, filename: att.name, mimeType: att.mimeType, inline });
  return { url, expiresInSeconds: env.SIGNED_URL_TTL_SECONDS, name: att.name, size: att.size, mimeType: att.mimeType, kind: att.kind };
}

export async function deleteAttachments(filter) {
  const rows = await Attachment.find(filter).select('storageKey');
  if (!rows.length) return 0;
  const storage = await getStorage();
  await Promise.all(rows.map((r) => storage.remove(r.storageKey).catch((e) => logger.warn('Storage delete failed', { error: e.message }))));
  await Attachment.deleteMany({ _id: { $in: rows.map((r) => r._id) } });
  return rows.length;
}
