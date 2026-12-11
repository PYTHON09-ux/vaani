import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../../config/env.js';

// Development-only driver. "Signed URLs" are HMAC capability tokens served by /api/media/local/:token.
const root = path.resolve(env.STORAGE_LOCAL_DIR);
const secret = crypto.createHmac('sha256', env.OTP_HMAC_SECRET).update('media-signing').digest();

const fileOf = (key) => {
  const p = path.join(root, key);
  if (!p.startsWith(root + path.sep)) throw new Error('Invalid storage key');
  return p;
};

export const signToken = (claims) => {
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${body}.${crypto.createHmac('sha256', secret).update(body).digest('base64url')}`;
};

export function verifyToken(token) {
  const [body, sig] = String(token).split('.');
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', secret).update(body).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  const claims = JSON.parse(Buffer.from(body, 'base64url').toString());
  return claims.exp > Date.now() ? claims : null;
}

export const localDriver = {
  name: 'local',
  async createUploadTarget({ key, mimeType, size }) {
    const token = signToken({ op: 'put', k: key, size, exp: Date.now() + env.SIGNED_URL_TTL_SECONDS * 1000 });
    return { url: `/api/media/local/${token}`, method: 'PUT', headers: { 'Content-Type': mimeType } };
  },
  async createDownloadUrl({ key, filename, mimeType, inline }) {
    const token = signToken({ op: 'get', k: key, mime: mimeType, name: filename, inline, exp: Date.now() + env.SIGNED_URL_TTL_SECONDS * 1000 });
    return `/api/media/local/${token}`;
  },
  async stat(key) {
    try { return { size: (await fs.promises.stat(fileOf(key))).size }; } catch { return null; }
  },
  async readHead(key, n = 512) {
    const fh = await fs.promises.open(fileOf(key), 'r');
    try { const buf = Buffer.alloc(n); const { bytesRead } = await fh.read(buf, 0, n, 0); return buf.subarray(0, bytesRead); } finally { await fh.close(); }
  },
  async remove(key) { await fs.promises.rm(fileOf(key), { force: true }); },
  // local-only helpers used by the capability routes
  pathFor: fileOf,
  async ensureDir(key) { await fs.promises.mkdir(path.dirname(fileOf(key)), { recursive: true }); },
};
