import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { signToken } from './local.js';

// Cloudinary driver. Design choices:
//  - Everything is uploaded as resource_type "raw" with delivery type "authenticated": bytes are stored as-is
//    (no transformations, no credit use for processing, and the same path works for encrypted blobs later).
//  - Uploads go browser -> Cloudinary directly (signed multipart POST); the server never sees the bytes.
//  - Downloads go through OUR signed, expiring proxy (/api/media/proxy/:token) so we control Content-Type,
//    Content-Disposition, nosniff and expiry. This costs API bandwidth; see docs/MEDIA.md.
// Signing is SHA-1 (Cloudinary's default account setting).
const BASE = () => `${env.CLOUDINARY_API_BASE}/v1_1/${env.CLOUDINARY_CLOUD_NAME}`;

export function sign(params) {
  const toSign = Object.keys(params).filter((k) => params[k] !== undefined && params[k] !== '').sort().map((k) => `${k}=${params[k]}`).join('&');
  return crypto.createHash('sha1').update(toSign + env.CLOUDINARY_API_SECRET).digest('hex');
}

const basic = () => `Basic ${Buffer.from(`${env.CLOUDINARY_API_KEY}:${env.CLOUDINARY_API_SECRET}`).toString('base64')}`;

// Expiring, signed URL of Cloudinary's download endpoint. Only ever fetched server-side by the proxy.
export function privateDownloadUrl(key, ttlSeconds = 60) {
  const params = { public_id: key, type: 'authenticated', timestamp: Math.floor(Date.now() / 1000), expires_at: Math.floor(Date.now() / 1000) + ttlSeconds };
  const q = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), api_key: env.CLOUDINARY_API_KEY, signature: sign(params) });
  return `${BASE()}/raw/download?${q}`;
}

export const cloudinaryDriver = {
  name: 'cloudinary',

  async createUploadTarget({ key }) {
    const params = { public_id: key, type: 'authenticated', timestamp: Math.floor(Date.now() / 1000) };
    return { url: `${BASE()}/raw/upload`, method: 'POST', headers: {}, fields: { ...params, api_key: env.CLOUDINARY_API_KEY, signature: sign(params) } };
  },

  async createDownloadUrl({ key, filename, mimeType, inline }) {
    return `/api/media/proxy/${signToken({ op: 'cld', k: key, mime: mimeType, name: filename, inline, exp: Date.now() + env.SIGNED_URL_TTL_SECONDS * 1000 })}`;
  },

  // Admin API lookup (rate-limited by Cloudinary per plan; one call per completed upload).
  async stat(key) {
    const res = await fetch(`${BASE()}/resources/raw/authenticated/${encodeURIComponent(key)}`, { headers: { Authorization: basic() }, signal: AbortSignal.timeout(15_000) });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Cloudinary lookup failed (HTTP ${res.status})`);
    return { size: (await res.json()).bytes };
  },

  async readHead(key, n = 512) {
    const res = await fetch(privateDownloadUrl(key), { headers: { Range: `bytes=0-${n - 1}` }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`Cloudinary download failed (HTTP ${res.status})`);
    const reader = res.body.getReader();
    const chunks = [];
    let got = 0;
    while (got < n) { // read only what we need, then abandon the stream
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value)); got += value.length;
    }
    reader.cancel().catch(() => {});
    return Buffer.concat(chunks).subarray(0, n);
  },

  async remove(key) {
    const params = { public_id: key, type: 'authenticated', timestamp: Math.floor(Date.now() / 1000) };
    const body = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), api_key: env.CLOUDINARY_API_KEY, signature: sign(params) });
    const res = await fetch(`${BASE()}/raw/destroy`, { method: 'POST', body, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`Cloudinary delete failed (HTTP ${res.status})`);
  },
};
