// Single source of truth for what can be uploaded. Anything not allow-listed is stored as an opaque
// download-only file (never rendered inline), and a small deny-list blocks executables outright.
const MB = 1024 * 1024;

export const LIMITS = { image: 16 * MB, video: 64 * MB, audio: 16 * MB, document: 50 * MB, file: 50 * MB, avatar: 5 * MB };
export const MAX_ATTACHMENTS_PER_MESSAGE = 10;
export const MAX_VOICE_MS = 15 * 60_000;

export const MIME_KIND = {
  'image/jpeg': 'image', 'image/png': 'image', 'image/webp': 'image', 'image/gif': 'image', // SVG is deliberately excluded (script risk)
  'video/mp4': 'video', 'video/webm': 'video', 'video/quicktime': 'video',
  'audio/webm': 'audio', 'audio/ogg': 'audio', 'audio/mp4': 'audio', 'audio/mpeg': 'audio', 'audio/wav': 'audio',
  'application/pdf': 'document',
  'application/msword': 'document',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'document',
  'application/vnd.ms-excel': 'document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'document',
  'application/vnd.ms-powerpoint': 'document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'document',
  'text/plain': 'document', 'text/csv': 'document',
};

// Only these are ever served with Content-Disposition: inline.
export const INLINE_KINDS = new Set(['image', 'video', 'audio']);

export const DENY_EXTENSIONS = new Set(['exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'pif', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'ps1', 'jar', 'apk', 'dll', 'lnk', 'sh', 'app', 'dmg', 'html', 'htm', 'svg']);

export const DISAPPEARING_OPTIONS = [0, 86_400, 604_800, 2_592_000]; // off, 24h, 7d, 30d
export const MAX_GROUP_MEMBERS = 256;
export const MAX_PINS = 3;

// Effective per-kind limit: our default, capped by STORAGE_MAX_FILE_MB (Cloudinary's free plan caps files at 10 MB).
import { env } from './env.js';
export function limitFor(kind) {
  const cap = env.STORAGE_MAX_FILE_MB || (env.STORAGE_DRIVER === 'cloudinary' ? 10 : 0);
  return cap ? Math.min(LIMITS[kind], cap * MB) : LIMITS[kind];
}
