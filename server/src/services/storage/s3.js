import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../../config/env.js';

// Private bucket + short-lived presigned URLs. NOTE: this is server-side-encrypted cloud storage, not E2EE.
// The bucket needs a CORS rule allowing PUT/GET from CLIENT_ORIGIN (see docs/MEDIA.md).
const client = new S3Client({
  region: env.S3_REGION,
  endpoint: env.S3_ENDPOINT || undefined,
  forcePathStyle: env.S3_FORCE_PATH_STYLE,
  credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
});
const Bucket = env.S3_BUCKET;

export const s3Driver = {
  name: 's3',
  async createUploadTarget({ key, mimeType, size }) {
    // ContentLength + ContentType are signed, so the uploader can't send a different size or type.
    const url = await getSignedUrl(client, new PutObjectCommand({ Bucket, Key: key, ContentType: mimeType, ContentLength: size }), { expiresIn: env.SIGNED_URL_TTL_SECONDS, signableHeaders: new Set(['content-type']) }); // the SDK leaves content-type unsigned by default
    return { url, method: 'PUT', headers: { 'Content-Type': mimeType } };
  },
  async createDownloadUrl({ key, filename, mimeType, inline }) {
    const safe = encodeURIComponent(filename).replace(/['()]/g, escape);
    return getSignedUrl(client, new GetObjectCommand({
      Bucket, Key: key, ResponseContentType: mimeType,
      ResponseContentDisposition: `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${safe}`,
    }), { expiresIn: env.SIGNED_URL_TTL_SECONDS });
  },
  async stat(key) {
    try { const r = await client.send(new HeadObjectCommand({ Bucket, Key: key })); return { size: r.ContentLength }; } catch (e) { if (e?.$metadata?.httpStatusCode === 404 || e?.name === 'NotFound') return null; throw e; }
  },
  async readHead(key, n = 512) {
    const r = await client.send(new GetObjectCommand({ Bucket, Key: key, Range: `bytes=0-${n - 1}` }));
    return Buffer.from(await r.Body.transformToByteArray());
  },
  async remove(key) { await client.send(new DeleteObjectCommand({ Bucket, Key: key })); },
};
