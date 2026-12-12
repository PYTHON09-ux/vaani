import { api } from './api.js';

// Upload = ask the server for a signed URL, PUT the bytes straight to storage (with progress + cancel),
// then tell the server to verify what landed. Files never pass through the JSON API.
export async function uploadFile(file, { conversationId, purpose = 'message', avatarFor, voice, durationMs, waveform, onProgress, signal } = {}) {
  const { attachment, upload } = await api('/media/uploads', {
    method: 'POST',
    body: { purpose, conversationId, avatarFor, filename: file.name || 'file', mimeType: file.type || 'application/octet-stream', size: file.size, voice, durationMs, waveform },
  });
  await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(upload.method, upload.url);
    Object.entries(upload.headers ?? {}).forEach(([k, v]) => xhr.setRequestHeader(k, v));
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error('Upload failed. Please try again.')));
    xhr.onerror = () => reject(new Error('Upload failed. Check your connection.'));
    xhr.onabort = () => reject(Object.assign(new Error('Upload cancelled'), { cancelled: true }));
    signal?.addEventListener('abort', () => xhr.abort());
    if (upload.fields) { // providers that want a signed multipart form (Cloudinary): extra fields first, file last
      const form = new FormData();
      Object.entries(upload.fields).forEach(([k, v]) => form.append(k, v));
      form.append('file', file);
      xhr.send(form);
    } else xhr.send(file); // S3-style presigned PUT and the local dev driver
  });
  return (await api(`/media/uploads/${attachment.id}/complete`, { method: 'POST' })).attachment;
}

// Signed URLs are short-lived; cache them until shortly before expiry and de-duplicate concurrent lookups.
const cache = new Map();
export function getMediaUrl(id) {
  const hit = cache.get(id);
  if (hit && hit.exp > Date.now()) return hit.promise;
  const promise = api(`/media/${id}/url`).then((d) => { cache.set(id, { promise: Promise.resolve(d), exp: Date.now() + (d.expiresInSeconds - 30) * 1000 }); return d; });
  cache.set(id, { promise, exp: Date.now() + 10_000 });
  promise.catch(() => cache.delete(id));
  return promise;
}

// Streams the file so we can show real progress, then saves it.
export async function downloadFile(id, onProgress) {
  const { url, name, size } = await getMediaUrl(id);
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error('Download failed.');
  const total = Number(res.headers.get('content-length')) || size;
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); got += value.length; onProgress?.(got / total);
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(chunks));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
