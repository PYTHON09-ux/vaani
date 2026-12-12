// Verifies YOUR configured storage end to end: signed upload -> lookup -> first-bytes read -> signed download -> delete.
// Usage: npm run storage:check -w server        (reads server/.env like the API does)
import crypto from 'node:crypto';
import http from 'node:http';
import { env } from '../src/config/env.js';
import { getStorage } from '../src/services/storage/index.js';
import { createApp } from '../src/app.js';

const ok = (m) => console.log(`  ✔ ${m}`);
let failed = false;
const step = async (name, fn) => { try { await fn(); ok(name); } catch (e) { failed = true; console.log(`  ✘ ${name}: ${e.message}`); } };

const bytes = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), crypto.randomBytes(2048)]);
const key = `check/${crypto.randomUUID()}`;
const storage = await getStorage();
const server = http.createServer(createApp());
await new Promise((r) => server.listen(0, r));
const local = `http://127.0.0.1:${server.address().port}`;
console.log(`Checking storage driver: ${storage.name}`);

await step('create signed upload target', async () => { globalThis.target = await storage.createUploadTarget({ key, mimeType: 'image/png', size: bytes.length }); });
await step('upload bytes with the signed target', async () => {
  const t = globalThis.target;
  const url = t.url.startsWith('/') ? local + t.url : t.url;
  let res;
  if (t.fields) { const f = new FormData(); Object.entries(t.fields).forEach(([k, v]) => f.append(k, v)); f.append('file', new Blob([bytes])); res = await fetch(url, { method: 'POST', body: f }); }
  else res = await fetch(url, { method: t.method, headers: t.headers, body: bytes });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
});
await step('look up object size', async () => { const s = await storage.stat(key); if (s?.size !== bytes.length) throw new Error(`expected ${bytes.length}, got ${JSON.stringify(s)}`); });
await step('read first bytes', async () => { const h = await storage.readHead(key, 8); if (!h.equals(bytes.subarray(0, 8))) throw new Error('bytes differ'); });
await step('download through the signed URL', async () => {
  const u = await storage.createDownloadUrl({ key, filename: 'check.png', mimeType: 'image/png', inline: true });
  const res = await fetch(u.startsWith('/') ? local + u : u);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (!Buffer.from(await res.arrayBuffer()).equals(bytes)) throw new Error('downloaded bytes differ');
});
await step('delete the object', async () => { await storage.remove(key); if (await storage.stat(key)) throw new Error('object still exists'); });

server.close();
console.log(failed ? '\nSome checks FAILED. Fix the configuration above before going live.' : '\nAll storage checks passed.');
process.exit(failed ? 1 : 0);
