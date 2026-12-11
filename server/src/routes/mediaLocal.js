import fs from 'node:fs';
import { Router } from 'express';
import { localDriver, verifyToken } from '../services/storage/local.js';

// Development-only capability URLs (STORAGE_DRIVER=local). Authorised by an HMAC-signed, expiring token,
// not by cookies, so they sit outside CSRF protection. Mounted BEFORE the JSON body parser: PUT is a raw stream.
const router = Router();

router.put('/:token', async (req, res) => {
  const claims = verifyToken(req.params.token);
  if (!claims || claims.op !== 'put') return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Upload link expired.' } });
  const declared = Number(req.headers['content-length'] ?? -1);
  if (declared !== claims.size) return res.status(400).json({ success: false, error: { code: 'SIZE_MISMATCH', message: 'Size does not match.' } });

  await localDriver.ensureDir(claims.k);
  const out = fs.createWriteStream(localDriver.pathFor(claims.k));
  let bytes = 0;
  let failed = false;
  const fail = (status, code) => {
    if (failed) return;
    failed = true;
    out.destroy();
    fs.rm(localDriver.pathFor(claims.k), { force: true }, () => {});
    if (!res.headersSent) res.status(status).json({ success: false, error: { code, message: 'Upload failed.' } });
    req.destroy();
  };
  req.on('data', (c) => { bytes += c.length; if (bytes > claims.size) fail(413, 'TOO_LARGE'); });
  req.on('error', () => fail(400, 'ABORTED'));
  req.on('aborted', () => fail(400, 'ABORTED'));
  out.on('error', () => fail(500, 'WRITE_FAILED'));
  out.on('finish', () => { if (!failed) res.status(200).json({ success: true, data: {} }); });
  req.pipe(out);
});

router.get('/:token', (req, res) => {
  const claims = verifyToken(req.params.token);
  if (!claims || claims.op !== 'get') return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Link expired.' } });
  const safe = encodeURIComponent(claims.name).replace(/['()]/g, escape);
  res.sendFile(localDriver.pathFor(claims.k), {
    headers: {
      'Content-Type': claims.mime,
      'Content-Disposition': `${claims.inline ? 'inline' : 'attachment'}; filename*=UTF-8''${safe}`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, max-age=300',
    },
  }, (err) => { if (err && !res.headersSent) res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'File not found.' } }); });
});

export default router;
