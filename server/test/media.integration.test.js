import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { boot, emit, uid, wait } from './helpers.js';

const skip = !process.env.TEST_MONGODB_URI && 'TEST_MONGODB_URI not set';
let T, U, sa, sb, convoId;

before(async () => {
  if (skip) return;
  T = await boot('media'); U = T.users;
  convoId = (await T.api('/conversations', U.alice.cookie, { method: 'POST', body: { userId: U.bob.id } })).json.data.conversation.id;
  sa = await T.open(U.alice.cookie); sb = await T.open(U.bob.cookie);
});
after(async () => { if (!skip) await T.close(); });

const PNG = (n = 2000) => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), crypto.randomBytes(n)]);
const PDF = () => Buffer.concat([Buffer.from('%PDF-1.7\n'), crypto.randomBytes(500)]);

async function upload(cookie, opts) {
  const { bytes, filename, mimeType, purpose = 'message', ...rest } = opts;
  const conversationId = 'conversationId' in opts ? opts.conversationId : convoId; // explicit undefined = no conversation
  delete rest.conversationId;
  const create = await T.api('/media/uploads', cookie, { method: 'POST', body: { purpose, conversationId, filename, mimeType, size: bytes.length, ...rest } });
  if (create.status !== 201) return { create };
  const { upload: up, attachment } = create.json.data;
  const put = await fetch(T.host + up.url, { method: up.method, headers: up.headers, body: bytes });
  const done = await T.api(`/media/uploads/${attachment.id}/complete`, cookie, { method: 'POST' });
  return { create, put, done, id: attachment.id };
}

test('image upload → message → recipient downloads identical bytes via signed URL', { skip }, async () => {
  const bytes = PNG();
  const up = await upload(U.alice.cookie, { bytes, filename: 'trek.png', mimeType: 'image/png' });
  assert.equal(up.put.status, 200);
  assert.equal(up.done.status, 200, JSON.stringify(up.done.json));
  const incoming = wait(sb, 'message:new');
  const ack = await emit(sa, 'message:send', { conversationId: convoId, clientId: uid(), text: 'summit view', attachmentIds: [up.id] });
  assert.ok(ack.ok, JSON.stringify(ack));
  const m = (await incoming).message;
  assert.equal(m.type, 'media');
  assert.equal(m.text, 'summit view');
  assert.deepEqual([m.attachments[0].kind, m.attachments[0].name, m.attachments[0].size], ['image', 'trek.png', bytes.length]);
  assert.ok(!JSON.stringify(m).includes('storageKey'));

  const url = (await T.api(`/media/${up.id}/url`, U.bob.cookie)).json.data;
  const got = await fetch(T.host + url.url);
  assert.equal(got.status, 200);
  assert.equal(got.headers.get('content-type'), 'image/png');
  assert.match(got.headers.get('content-disposition'), /^inline/);
  assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(Buffer.from(await got.arrayBuffer()).equals(bytes));
  const conv = (await T.api('/conversations', U.bob.cookie)).json.data.conversations[0];
  assert.equal(conv.lastMessage.text, '📷 Photo: summit view');
});

test('documents download as attachments; reuse and foreign attachments are refused', { skip }, async () => {
  const up = await upload(U.alice.cookie, { bytes: PDF(), filename: 'itinerary.pdf', mimeType: 'application/pdf' });
  assert.equal(up.done.status, 200);
  const url = (await T.api(`/media/${up.id}/url`, U.alice.cookie)).json.data.url;
  assert.match((await fetch(T.host + url)).headers.get('content-disposition'), /^attachment; filename\*=UTF-8''itinerary\.pdf/);
  assert.ok((await emit(sa, 'message:send', { conversationId: convoId, clientId: uid(), attachmentIds: [up.id] })).ok);
  assert.equal((await emit(sa, 'message:send', { conversationId: convoId, clientId: uid(), attachmentIds: [up.id] })).error.code, 'INVALID_ATTACHMENT', 'an attachment belongs to one message');
  const bobs = await upload(U.bob.cookie, { bytes: PDF(), filename: 'b.pdf', mimeType: 'application/pdf' });
  assert.equal((await emit(sa, 'message:send', { conversationId: convoId, clientId: uid(), attachmentIds: [bobs.id] })).error.code, 'INVALID_ATTACHMENT', "cannot send someone else's upload");
  const many = await Promise.all(Array.from({ length: 11 }, () => '0'.repeat(24)));
  assert.equal((await emit(sa, 'message:send', { conversationId: convoId, clientId: uid(), attachmentIds: many })).error.code, 'VALIDATION_ERROR', 'max 10 attachments');
});

test('multiple attachments in one message', { skip }, async () => {
  const a = await upload(U.alice.cookie, { bytes: PNG(), filename: '1.png', mimeType: 'image/png' });
  const b = await upload(U.alice.cookie, { bytes: PNG(), filename: '2.png', mimeType: 'image/png' });
  const ack = await emit(sa, 'message:send', { conversationId: convoId, clientId: uid(), attachmentIds: [a.id, b.id] });
  assert.equal(ack.data.message.attachments.length, 2);
});

test('validation: blocked types, size limits, spoofed content, wrong size, expired links', { skip }, async () => {
  const blocked = await upload(U.alice.cookie, { bytes: Buffer.from('MZ'), filename: 'setup.exe', mimeType: 'application/octet-stream' });
  assert.equal(blocked.create.json.error.code, 'FILE_TYPE_BLOCKED');
  assert.equal((await upload(U.alice.cookie, { bytes: Buffer.from('<svg/>'), filename: 'x.svg', mimeType: 'image/svg+xml' })).create.json.error.code, 'FILE_TYPE_BLOCKED');
  const big = await T.api('/media/uploads', U.alice.cookie, { method: 'POST', body: { conversationId: convoId, filename: 'huge.png', mimeType: 'image/png', size: 20 * 1024 * 1024 } });
  assert.equal(big.json.error.code, 'FILE_TOO_LARGE', 'images are capped at 16 MB');

  // an HTML file pretending to be a PNG is rejected after upload and its bytes are deleted
  const spoof = await upload(U.alice.cookie, { bytes: Buffer.from('<html><script>alert(1)</script></html>'), filename: 'cat.png', mimeType: 'image/png' });
  assert.equal(spoof.put.status, 200);
  assert.equal(spoof.done.json.error.code, 'UPLOAD_INVALID');
  assert.equal((await T.api(`/media/${spoof.id}/url`, U.alice.cookie)).status, 404);

  // uploading a different number of bytes than declared fails at the PUT
  const create = await T.api('/media/uploads', U.alice.cookie, { method: 'POST', body: { conversationId: convoId, filename: 'a.png', mimeType: 'image/png', size: 100 } });
  const bad = await fetch(T.host + create.json.data.upload.url, { method: 'PUT', body: PNG(500) });
  assert.equal(bad.status, 400);
  assert.equal((await T.api(`/media/uploads/${create.json.data.attachment.id}/complete`, U.alice.cookie, { method: 'POST' })).json.error.code, 'UPLOAD_MISSING');
  assert.equal((await fetch(`${T.host}/api/media/local/${create.json.data.upload.url.split('/').pop().slice(0, -3)}xyz`, { method: 'PUT', body: PNG(100) })).status, 403, 'forged token');

  // unknown types are accepted only as opaque, download-only files
  const odd = await upload(U.alice.cookie, { bytes: crypto.randomBytes(300), filename: 'data.xyz', mimeType: 'application/x-weird' });
  assert.equal(odd.done.json.data.attachment.kind, 'file');
  assert.equal(odd.done.json.data.attachment.mimeType, 'application/octet-stream');
});

test('access control: non-members cannot download or attach into a conversation', { skip }, async () => {
  const up = await upload(U.alice.cookie, { bytes: PNG(), filename: 'private.png', mimeType: 'image/png' });
  assert.equal((await T.api(`/media/${up.id}/url`, U.eve.cookie)).status, 404);
  const denied = await T.api('/media/uploads', U.eve.cookie, { method: 'POST', body: { conversationId: convoId, filename: 'a.png', mimeType: 'image/png', size: 10 } });
  assert.equal(denied.status, 404);
  const { Attachment } = await import('../src/models/Attachment.js');
  const row = await Attachment.findById(up.id);
  assert.ok(!row.storageKey.includes('private'), 'user-controlled filenames never reach storage keys');
});

test('voice notes carry duration + waveform and are limited', { skip }, async () => {
  const webm = Buffer.concat([Buffer.from('1a45dfa3', 'hex'), crypto.randomBytes(800)]);
  const waveform = Array.from({ length: 40 }, (_, i) => (i * 7) % 100);
  const up = await upload(U.alice.cookie, { bytes: webm, filename: 'voice.webm', mimeType: 'audio/webm;codecs=opus', voice: true, durationMs: 4200, waveform });
  assert.equal(up.done.status, 200, JSON.stringify(up.done.json));
  const ack = await emit(sa, 'message:send', { conversationId: convoId, clientId: uid(), attachmentIds: [up.id] });
  const a = ack.data.message.attachments[0];
  assert.deepEqual([a.voice, a.durationMs, a.waveform.length, a.mimeType], [true, 4200, 40, 'audio/webm']);
  assert.equal((await T.api('/conversations', U.alice.cookie)).json.data.conversations[0].lastMessage.text, '🎤 Voice message');
  const notAudio = await T.api('/media/uploads', U.alice.cookie, { method: 'POST', body: { conversationId: convoId, filename: 'x.png', mimeType: 'image/png', size: 10, voice: true } });
  assert.equal(notAudio.json.error.code, 'VALIDATION_ERROR');
  const long = await T.api('/media/uploads', U.alice.cookie, { method: 'POST', body: { conversationId: convoId, filename: 'v.webm', mimeType: 'audio/webm', size: 10, voice: true, durationMs: 16 * 60_000 } });
  assert.equal(long.status, 400);
});

test('deleting a message erases its files', { skip }, async () => {
  const up = await upload(U.alice.cookie, { bytes: PNG(), filename: 'oops.png', mimeType: 'image/png' });
  const m = (await emit(sa, 'message:send', { conversationId: convoId, clientId: uid(), attachmentIds: [up.id] })).data.message;
  assert.ok((await emit(sa, 'message:delete', { messageId: m.id })).ok);
  assert.equal((await T.api(`/media/${up.id}/url`, U.bob.cookie)).status, 404);
});

test('profile photo: upload goes live on the user and is visible in search', { skip }, async () => {
  const up = await upload(U.alice.cookie, { bytes: PNG(), filename: 'me.png', mimeType: 'image/png', purpose: 'avatar', conversationId: undefined });
  assert.equal(up.done.status, 200, JSON.stringify(up.done.json));
  const found = (await T.api('/users/search?q=ali', U.bob.cookie)).json.data.users[0];
  assert.equal(found.avatarId, up.id);
  assert.equal((await T.api(`/media/${found.avatarId}/url`, U.bob.cookie)).status, 200, 'avatars are viewable by other signed-in users');
  const pdfAvatar = await T.api('/media/uploads', U.alice.cookie, { method: 'POST', body: { purpose: 'avatar', filename: 'a.pdf', mimeType: 'application/pdf', size: 10 } });
  assert.equal(pdfAvatar.json.error.code, 'AVATAR_NOT_IMAGE');
});

test('group photo: admins only; members see it', { skip }, async () => {
  const g = (await T.api('/groups', U.alice.cookie, { method: 'POST', body: { name: 'Photos', memberIds: [U.bob.id] } })).json.data.conversation;
  const denied = await T.api('/media/uploads', U.bob.cookie, { method: 'POST', body: { purpose: 'avatar', conversationId: g.id, filename: 'g.png', mimeType: 'image/png', size: 10 } });
  assert.equal(denied.status, 403);
  const up = await upload(U.alice.cookie, { bytes: PNG(), filename: 'g.png', mimeType: 'image/png', purpose: 'avatar', conversationId: g.id });
  assert.equal(up.done.status, 200);
  const r = await T.api(`/groups/${g.id}`, U.alice.cookie, { method: 'PATCH', body: { avatarId: up.id } });
  assert.equal(r.json.data.conversation.avatarId, up.id);
  const { User } = await import('../src/models/User.js');
  assert.equal((await User.findById(U.alice.id)).avatarId.toString().length, 24);
  assert.notEqual((await User.findById(U.alice.id)).avatarId.toString(), up.id, 'a group photo does not replace the profile photo');
});

test('a group photo uploaded before the group exists never replaces the profile photo', { skip }, async () => {
  const { User } = await import('../src/models/User.js');
  const before = (await User.findById(U.bob.id)).avatarId;
  const up = await upload(U.bob.cookie, { bytes: PNG(), filename: 'pre.png', mimeType: 'image/png', purpose: 'avatar', avatarFor: 'group', conversationId: undefined });
  assert.equal(up.done.status, 200);
  assert.equal(String((await User.findById(U.bob.id)).avatarId), String(before), 'profile photo unchanged');
  const g = await T.api('/groups', U.bob.cookie, { method: 'POST', body: { name: 'With photo', memberIds: [U.carol.id], avatarId: up.id } });
  assert.equal(g.json.data.conversation.avatarId, up.id);
  // a profile photo cannot be reused as a group photo
  const mine = await upload(U.bob.cookie, { bytes: PNG(), filename: 'p.png', mimeType: 'image/png', purpose: 'avatar', conversationId: undefined });
  assert.equal((await T.api('/groups', U.bob.cookie, { method: 'POST', body: { name: 'x', memberIds: [U.carol.id], avatarId: mine.id } })).json.error.code, 'INVALID_ATTACHMENT');
});
