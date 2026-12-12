import { Readable } from 'node:stream';
import { Router } from 'express';
import { verifyToken } from '../services/storage/local.js';
import { privateDownloadUrl } from '../services/storage/cloudinary.js';

// Streams a Cloudinary object through the API under our signed, expiring token (see cloudinary.js).
const router = Router();

router.get('/:token', async (req, res) => {
  const claims = verifyToken(req.params.token);
  if (!claims || claims.op !== 'cld') return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Link expired.' } });
  const controller = new AbortController();
  res.on('close', () => controller.abort());
  try {
    const upstream = await fetch(privateDownloadUrl(claims.k), { headers: req.headers.range ? { Range: req.headers.range } : {}, signal: controller.signal });
    if (!upstream.ok && upstream.status !== 206) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'File not found.' } });
    const safe = encodeURIComponent(claims.name).replace(/['()]/g, escape);
    res.status(upstream.status);
    res.set({
      'Content-Type': claims.mime,
      'Content-Disposition': `${claims.inline ? 'inline' : 'attachment'}; filename*=UTF-8''${safe}`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, max-age=300',
      'Accept-Ranges': 'bytes',
    });
    for (const h of ['content-length', 'content-range']) if (upstream.headers.get(h)) res.set(h, upstream.headers.get(h));
    Readable.fromWeb(upstream.body).on('error', () => res.destroy()).pipe(res);
  } catch (err) {
    if (!res.headersSent) res.status(502).json({ success: false, error: { code: 'STORAGE_UNAVAILABLE', message: 'Could not fetch the file.' } });
  }
});

export default router;
