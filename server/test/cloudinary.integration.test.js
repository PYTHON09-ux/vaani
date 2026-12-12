// Runs the whole media flow with STORAGE_DRIVER=cloudinary against an in-test FAKE Cloudinary that implements the
// documented signing/upload/download/destroy contract independently. It proves our side is self-consistent;
// it cannot prove Cloudinary behaves as documented. Use `npm run storage:check` against your real account.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { boot, emit, uid } from './helpers.js';

const skip = !process.env.TEST_MONGODB_URI && 'TEST_MONGODB_URI not set';
const SECRET = 'cld-secret', KEY = 'cld-key';
const objects = new Map();
const log = { upload: 0, download: 0, destroy: 0, lookup: 0 };
let fake, T, U, sa, convoId;

const sig = (params) => crypto.createHash('sha1').update(Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&') + SECRET).digest('hex');

async function startFake() {
  fake = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url, 'http://x');
    const json = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const path = url.pathname.replace('/v1_1/demo', '');
    try {
      if (req.method === 'POST' && path === '/raw/upload') {
        const form = await new Response(body, { headers: { 'content-type': req.headers['content-type'] } }).formData();
        const f = Object.fromEntries([...form.entries()].filter(([k]) => k !== 'file'));
        const { signature, api_key: apiKey, ...signed } = f;
        if (apiKey !== KEY || signature !== sig(signed)) return json(401, { error: { message: 'Invalid Signature' } });
        if (signed.type !== 'authenticated') return json(400, { error: { message: 'must be authenticated' } });
        const buf = Buffer.from(await form.get('file').arrayBuffer());
        if (buf.length > 10 * 1048576) return json(400, { error: { message: 'File size too large' } });
        objects.set(signed.public_id, buf); log.upload++;
        return json(200, { public_id: signed.public_id, bytes: buf.length, resource_type: 'raw', type: 'authenticated' });
      }
      if (req.method === 'GET' && path === '/raw/download') {
        const q = Object.fromEntries(url.searchParams);
        const { signature, api_key: apiKey, ...signed } = q;
        if (apiKey !== KEY || signature !== sig(signed)) return json(401, { error: { message: 'Invalid Signature' } });
        if (Number(signed.expires_at) < Date.now() / 1000) return json(401, { error: { message: 'Request expired' } });
        const buf = objects.get(signed.public_id);
        if (!buf) return json(404, { error: { message: 'Not found' } });
        log.download++;
        const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
        if (m) { const a = +m[1], b = Math.min(m[2] ? +m[2] : buf.length - 1, buf.length - 1); res.writeHead(206, { 'content-range': `bytes ${a}-${b}/${buf.length}`, 'content-length': b - a + 1 }); return res.end(buf.subarray(a, b + 1)); }
        res.writeHead(200, { 'content-length': buf.length }); return res.end(buf);
      }
      if (req.method === 'GET' && path.startsWith('/resources/raw/authenticated/')) {
        if (req.headers.authorization !== `Basic ${Buffer.from(`${KEY}:${SECRET}`).toString('base64')}`) return json(401, {});
        const buf = objects.get(decodeURIComponent(path.split('/resources/raw/authenticated/')[1]));
        log.lookup++;
        return buf ? json(200, { bytes: buf.length }) : json(404, {});
      }
      if (req.method === 'POST' && path === '/raw/destroy') {
        const f = Object.fromEntries(new URLSearchParams(body.toString()));
        const { signature, api_key: apiKey, ...signed } = f;
        if (apiKey !== KEY || signature !== sig(signed)) return json(401, {});
        objects.delete(signed.public_id); log.destroy++;
        return json(200, { result: 'ok' });
      }
      json(404, {});
    } catch (e) { json(500, { error: { message: e.message } }); }
  });
  await new Promise((r) => fake.listen(0, r));
  return `http://127.0.0.1:${fake.address().port}`;
}

before(async () => {
  if (skip) return;
  Object.assign(process.env, { STORAGE_DRIVER: 'cloudinary', CLOUDINARY_CLOUD_NAME: 'demo', CLOUDINARY_API_KEY: KEY, CLOUDINARY_API_SECRET: SECRET, CLOUDINARY_API_BASE: await startFake() });
  T = await boot('cloudinary'); U = T.users;
  convoId = (await T.api('/conversations', U.alice.cookie, { method: 'POST', body: { userId: U.bob.id } })).json.data.conversation.id;
  sa = await T.open(U.alice.cookie);
});
after(async () => { if (skip) return; await T.close(); await new Promise((r) => fake.close(r)); });

const PNG = (n = 3000) => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), crypto.randomBytes(n)]);
async function upload(cookie, bytes, { filename = 'a.png', mimeType = 'image/png', conversationId = convoId, declared = bytes.length } = {}) {
  const create = await T.api('/media/uploads', cookie, { method: 'POST', body: { conversationId, filename, mimeType, size: declared } });
  if (create.status !== 201) return { create };
  const { upload: up, attachment } = create.json.data;
  const form = new FormData();
  Object.entries(up.fields).forEach(([k, v]) => form.append(k, v));
  form.append('file', new Blob([bytes]));
  const put = await fetch(up.url, { method: up.method, body: form });
  const done = await T.api(`/media/uploads/${attachment.id}/complete`, cookie, { method: 'POST' });
  return { create, put, done, id: attachment.id, up };
}

test('upload target is a signed multipart form that never contains the API secret', { skip }, async () => {
  const r = await upload(U.alice.cookie, PNG());
  assert.equal(r.create.status, 201);
  assert.ok(r.up.fields.signature && r.up.fields.public_id.startsWith('message/'));
  assert.equal(r.up.fields.type, 'authenticated');
  assert.ok(!JSON.stringify(r.create.json).includes(SECRET));
  assert.match(r.up.url, /\/v1_1\/demo\/raw\/upload$/);
  assert.equal(r.put.status, 200);
  assert.equal(r.done.status, 200, JSON.stringify(r.done.json));
  assert.ok(log.lookup > 0);
});

test('a signature for one public_id cannot be reused for another object', { skip }, async () => {
  const c = await T.api('/media/uploads', U.alice.cookie, { method: 'POST', body: { conversationId: convoId, filename: 'x.png', mimeType: 'image/png', size: 100 } });
  const f = new FormData();
  Object.entries({ ...c.json.data.upload.fields, public_id: 'message/someone-else/object' }).forEach(([k, v]) => f.append(k, v));
  f.append('file', new Blob([PNG(50)]));
  assert.equal((await fetch(c.json.data.upload.url, { method: 'POST', body: f })).status, 401);
});

test('download goes through our expiring proxy with safe headers, Range support and membership checks', { skip }, async () => {
  const bytes = PNG(5000);
  const up = await upload(U.alice.cookie, bytes, { filename: 'trek.png' });
  const sb = await T.open(U.bob.cookie);
  assert.ok((await emit(sa, 'message:send', { conversationId: convoId, clientId: uid(), attachmentIds: [up.id] })).ok);
  const d = (await T.api(`/media/${up.id}/url`, U.bob.cookie)).json.data;
  assert.match(d.url, /^\/api\/media\/proxy\//, 'clients never receive a Cloudinary URL');
  const res = await fetch(T.host + d.url);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.match(res.headers.get('content-disposition'), /^inline/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(bytes));
  const part = await fetch(T.host + d.url, { headers: { range: 'bytes=0-9' } });
  assert.equal(part.status, 206);
  assert.equal((await part.arrayBuffer()).byteLength, 10);

  const pdf = await upload(U.alice.cookie, Buffer.concat([Buffer.from('%PDF-1.7\n'), crypto.randomBytes(300)]), { filename: 'plan.pdf', mimeType: 'application/pdf' });
  const pd = (await T.api(`/media/${pdf.id}/url`, U.alice.cookie)).json.data.url;
  assert.match((await fetch(T.host + pd)).headers.get('content-disposition'), /^attachment/);

  assert.equal((await T.api(`/media/${up.id}/url`, U.eve.cookie)).status, 404);
  assert.equal((await fetch(`${T.host}/api/media/proxy/${d.url.split('/').pop().slice(0, -4)}AAAA`)).status, 403, 'tampered token');
  sb.close();
});

test('size mismatch and spoofed content are rejected and the object is deleted from Cloudinary', { skip }, async () => {
  const before = log.destroy;
  const bad = await upload(U.alice.cookie, PNG(900), { declared: 500 }); // declares 500 bytes, uploads ~900
  assert.equal(bad.done.json.error.code, 'UPLOAD_INVALID');
  const spoof = await upload(U.alice.cookie, Buffer.from('<html><script>alert(1)</script></html>'));
  assert.equal(spoof.done.json.error.code, 'UPLOAD_INVALID');
  assert.equal(log.destroy - before, 2, 'both bad objects were destroyed');
});

test('free-plan limits are respected: 10 MB cap for every kind', { skip }, async () => {
  const big = await T.api('/media/uploads', U.alice.cookie, { method: 'POST', body: { conversationId: convoId, filename: 'm.mp4', mimeType: 'video/mp4', size: 20 * 1048576 } });
  assert.equal(big.json.error.code, 'FILE_TOO_LARGE');
  assert.match(big.json.error.message, /10 MB/);
  const ok = await T.api('/media/uploads', U.alice.cookie, { method: 'POST', body: { conversationId: convoId, filename: 'm.mp4', mimeType: 'video/mp4', size: 9 * 1048576 } });
  assert.equal(ok.status, 201);
});

test('deleting a message removes its object from Cloudinary', { skip }, async () => {
  const up = await upload(U.alice.cookie, PNG());
  const m = (await emit(sa, 'message:send', { conversationId: convoId, clientId: uid(), attachmentIds: [up.id] })).data.message;
  const before = log.destroy;
  assert.ok((await emit(sa, 'message:delete', { messageId: m.id })).ok);
  assert.equal(log.destroy, before + 1);
  assert.equal((await T.api(`/media/${up.id}/url`, U.bob.cookie)).status, 404);
});
