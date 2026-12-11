import test from 'node:test';
import assert from 'node:assert/strict';

// Offline check that the S3 driver signs what we expect. It does NOT talk to a real bucket.
process.env.MONGODB_URI = 'mongodb://x/y';
process.env.OTP_HMAC_SECRET = 'z'.repeat(48);
process.env.NODE_ENV = 'test';
Object.assign(process.env, { S3_BUCKET: 'vaani-media', S3_REGION: 'ap-south-1', S3_ACCESS_KEY_ID: 'AKIATEST', S3_SECRET_ACCESS_KEY: 'secret', SIGNED_URL_TTL_SECONDS: '120' });
const { s3Driver } = await import('../src/services/storage/s3.js');

test('S3 upload URL is short-lived and binds content type and length', async () => {
  const t = await s3Driver.createUploadTarget({ key: 'message/u1/abc', mimeType: 'image/png', size: 1234 });
  const u = new URL(t.url);
  assert.equal(t.method, 'PUT');
  assert.match(u.hostname, /vaani-media\.s3\.ap-south-1\.amazonaws\.com/);
  assert.equal(u.searchParams.get('X-Amz-Expires'), '120');
  assert.ok(u.searchParams.get('X-Amz-Signature'));
  const signed = u.searchParams.get('X-Amz-SignedHeaders');
  assert.ok(signed.includes('content-length') && signed.includes('content-type'), signed);
});

test('S3 download URL forces attachment disposition for non-inline types and carries no credentials', async () => {
  const url = await s3Driver.createDownloadUrl({ key: 'message/u1/abc', filename: 'plan (final).pdf', mimeType: 'application/pdf', inline: false });
  const u = new URL(url);
  assert.match(u.searchParams.get('response-content-disposition'), /^attachment; filename\*=UTF-8''plan%20%28final%29\.pdf$/);
  assert.equal(u.searchParams.get('response-content-type'), 'application/pdf');
  assert.ok(!url.includes('secret'));
});
