import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, emit, uid, wait } from './helpers.js';

const REDIS = process.env.TEST_REDIS_URL;
if (REDIS) { process.env.REDIS_URL = REDIS; process.env.SWEEP_INTERVAL_MS = '1000'; } // before env.js is first imported

const skip = !process.env.TEST_MONGODB_URI && 'TEST_MONGODB_URI not set';
let T, U, sa, sb, dm, Message;

before(async () => {
  if (skip) return;
  T = await boot('features'); U = T.users;
  Message = (await import('../src/models/Message.js')).Message;
  dm = (await T.api('/conversations', U.alice.cookie, { method: 'POST', body: { userId: U.bob.id } })).json.data.conversation.id;
  sa = await T.open(U.alice.cookie); sb = await T.open(U.bob.cookie);
});
after(async () => { if (!skip) await T.close(); });

const send = (s, conversationId, extra = {}) => emit(s, 'message:send', { conversationId, clientId: uid(), ...extra });

test('stickers: catalog, send as standalone message, recents, favorites, search, safe SVG delivery', { skip }, async () => {
  const lib = (await T.api('/stickers/library', U.alice.cookie)).json.data;
  assert.equal(lib.packs.length, 2);
  assert.equal(lib.packs.reduce((n, p) => n + p.stickers.length, 0), 20);
  assert.ok(lib.packs.every((p) => p.installed));
  assert.ok(!JSON.stringify(lib).includes('<svg'), 'catalog carries no artwork');
  const chai = lib.packs[1].stickers.find((s) => s.label === 'Chai time');

  const incoming = wait(sb, 'message:new');
  const ack = await send(sa, dm, { stickerId: chai.id });
  assert.ok(ack.ok, JSON.stringify(ack));
  assert.deepEqual([ack.data.message.type, ack.data.message.sticker.label], ['sticker', 'Chai time']);
  assert.equal((await incoming).message.sticker.id, chai.id);
  assert.equal((await send(sa, dm, { stickerId: chai.id, text: 'hi' })).error.code, 'VALIDATION_ERROR', 'stickers stand alone');
  assert.equal((await send(sa, dm, { stickerId: 'f'.repeat(24) })).error.code, 'INVALID_STICKER');
  assert.equal((await emit(sa, 'message:edit', { messageId: ack.data.message.id, text: 'x' })).error.code, 'NOT_EDITABLE');
  assert.equal((await T.api('/conversations', U.bob.cookie)).json.data.conversations[0].lastMessage.text, 'Sticker');

  const after1 = (await T.api('/stickers/library', U.alice.cookie)).json.data;
  assert.deepEqual(after1.recents, [chai.id]);
  await send(sa, dm, { stickerId: chai.id }); // re-sending doesn't duplicate recents
  assert.equal((await T.api('/stickers/library', U.alice.cookie)).json.data.recents.length, 1);

  assert.equal((await T.api(`/stickers/${chai.id}/favorite`, U.alice.cookie, { method: 'PUT' })).status, 200);
  assert.deepEqual((await T.api('/stickers/library', U.alice.cookie)).json.data.favorites, [chai.id]);
  await T.api(`/stickers/${chai.id}/favorite`, U.alice.cookie, { method: 'DELETE' });
  assert.deepEqual((await T.api('/stickers/library', U.alice.cookie)).json.data.favorites, []);

  const pack = lib.packs[0];
  await T.api(`/stickers/packs/${pack.id}/install`, U.alice.cookie, { method: 'DELETE' });
  assert.equal((await T.api('/stickers/library', U.alice.cookie)).json.data.packs.find((p) => p.id === pack.id).installed, false);
  assert.equal((await T.api('/stickers/library', U.bob.cookie)).json.data.packs.find((p) => p.id === pack.id).installed, true, 'per-user');
  await T.api(`/stickers/packs/${pack.id}/install`, U.alice.cookie, { method: 'PUT' });

  assert.equal((await T.api('/stickers/search?q=chai', U.alice.cookie)).json.data.stickers[0].id, chai.id);
  assert.equal((await T.api('/stickers/search?q=rain', U.alice.cookie)).json.data.stickers[0].label, 'Baarish', 'keyword search');

  const res = await fetch(`${T.base}/stickers/${chai.id}/image`, { headers: { cookie: U.alice.cookie } });
  assert.match(res.headers.get('content-type'), /^image\/svg\+xml/);
  assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
  assert.match(await res.text(), /Chai time/);
  assert.equal((await fetch(`${T.base}/stickers/${chai.id}/image`)).status, 401);
});

test('pinning: limit of 3, permissions, live event, unpin, deleting unpins', { skip }, async () => {
  const ids = [];
  for (let i = 0; i < 4; i++) ids.push((await send(sa, dm, { text: `pin me ${i}` })).data.message.id);
  const ev = wait(sb, 'message:pin');
  assert.ok((await emit(sb, 'message:pin', { messageId: ids[0], pinned: true })).ok, 'either side of a 1:1 chat may pin');
  assert.equal((await ev).messageId, ids[0]);
  await emit(sa, 'message:pin', { messageId: ids[1], pinned: true });
  await emit(sa, 'message:pin', { messageId: ids[2], pinned: true });
  assert.equal((await emit(sa, 'message:pin', { messageId: ids[3], pinned: true })).error.code, 'PIN_LIMIT');
  const pins = (await T.api(`/conversations/${dm}/pins`, U.bob.cookie)).json.data.messages;
  assert.deepEqual(pins.map((m) => m.id), [ids[2], ids[1], ids[0]], 'newest pin first');
  assert.ok(pins.every((m) => m.pinnedAt));
  await emit(sa, 'message:delete', { messageId: ids[2] });
  assert.equal((await T.api(`/conversations/${dm}/pins`, U.bob.cookie)).json.data.messages.length, 2, 'deleted messages are unpinned');
  assert.ok((await emit(sa, 'message:pin', { messageId: ids[3], pinned: true })).ok, 'a slot freed up');
  assert.ok((await emit(sa, 'message:pin', { messageId: ids[3], pinned: false })).ok);
  assert.equal((await T.api(`/conversations/${dm}/pins`, U.eve.cookie)).status, 404);

  const g = (await T.api('/groups', U.alice.cookie, { method: 'POST', body: { name: 'Pins', memberIds: [U.bob.id] } })).json.data.conversation;
  await T.api(`/groups/${g.id}`, U.alice.cookie, { method: 'PATCH', body: { settings: { membersCanPin: false } } });
  const gm = (await send(sa, g.id, { text: 'rules' })).data.message;
  assert.equal((await emit(sb, 'message:pin', { messageId: gm.id, pinned: true })).error.code, 'FORBIDDEN');
  assert.ok((await emit(sa, 'message:pin', { messageId: gm.id, pinned: true })).ok);
});

test('disappearing messages: setting, visible notice, per-message expiry, instant invisibility, sweeper cleanup', { skip }, async () => {
  const before = (await send(sa, dm, { text: 'before timer' })).data.message;
  assert.equal(before.expiresAt, null);
  assert.equal((await T.api(`/conversations/${dm}/disappearing`, U.alice.cookie, { method: 'PUT', body: { seconds: 5 } })).status, 400);
  assert.equal((await T.api(`/conversations/${dm}/disappearing`, U.eve.cookie, { method: 'PUT', body: { seconds: 86400 } })).status, 404);

  const notice = wait(sb, 'message:new', 3000, (e) => e.message.type === 'system');
  const r = await T.api(`/conversations/${dm}/disappearing`, U.alice.cookie, { method: 'PUT', body: { seconds: 86400 } });
  assert.equal(r.json.data.conversation.disappearingSeconds, 86400);
  const sys = (await notice).message.system;
  assert.deepEqual([sys.kind, sys.data.seconds, sys.actorName], ['disappearing_changed', 86400, 'Alice'], 'both sides see who changed it');

  const timed = (await send(sa, dm, { text: 'this will vanish' })).data.message;
  const ttl = new Date(timed.expiresAt) - new Date(timed.createdAt);
  assert.ok(Math.abs(ttl - 86_400_000) < 2000, 'expires 24h after sending');
  assert.equal((await Message.findById(before.id)).expiresAt, null, 'older messages are unaffected');

  // keep a media message to prove files are removed too
  const { Attachment } = await import('../src/models/Attachment.js');
  const { getStorage } = await import('../src/services/storage/index.js');
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(300, 7)]);
  const c = await T.api('/media/uploads', U.alice.cookie, { method: 'POST', body: { conversationId: dm, filename: 'v.png', mimeType: 'image/png', size: png.length } });
  await fetch(T.host + c.json.data.upload.url, { method: 'PUT', headers: c.json.data.upload.headers, body: png });
  await T.api(`/media/uploads/${c.json.data.attachment.id}/complete`, U.alice.cookie, { method: 'POST' });
  const mediaMsg = (await send(sa, dm, { attachmentIds: [c.json.data.attachment.id] })).data.message;
  const key = (await Attachment.findById(c.json.data.attachment.id)).storageKey;
  const storage = await getStorage();
  assert.ok(await storage.stat(key));

  // time passes: both timed messages expire
  await Message.updateMany({ _id: { $in: [timed.id, mediaMsg.id] } }, { expiresAt: new Date(Date.now() - 1000) });
  const hist = (await T.api(`/conversations/${dm}/messages?limit=50`, U.bob.cookie)).json.data.messages;
  assert.ok(!hist.some((m) => [timed.id, mediaMsg.id].includes(m.id)), 'expired messages are inaccessible even before the sweeper runs');
  assert.equal((await T.api(`/conversations/${dm}/pins`, U.bob.cookie)).status, 200);

  const expired = wait(sb, 'message:expired', 5000);
  const { sweepExpired } = await import('../src/services/message.service.js');
  const res = await sweepExpired();
  assert.equal(res.removed, 2);
  assert.deepEqual((await expired).messageIds.sort(), [timed.id, mediaMsg.id].sort());
  assert.equal(await Message.findById(timed.id), null);
  assert.equal(await storage.stat(key), null, 'file removed from storage');
  assert.equal(await Attachment.findById(c.json.data.attachment.id), null);

  const list = (await T.api('/conversations', U.bob.cookie)).json.data.conversations.find((x) => x.id === dm);
  assert.notEqual(list.lastMessage.id, mediaMsg.id, 'conversation preview no longer points at an expired message');
  assert.equal(list.unreadCount, (await Message.countDocuments({ conversationId: dm, recipients: U.bob.user._id, readBy: { $ne: U.bob.user._id }, deletedAt: null })));

  await T.api(`/conversations/${dm}/disappearing`, U.alice.cookie, { method: 'PUT', body: { seconds: 0 } });
  assert.equal((await send(sa, dm, { text: 'permanent again' })).data.message.expiresAt, null);
});

test('disappearing setting in groups is admin-only', { skip }, async () => {
  const g = (await T.api('/groups', U.alice.cookie, { method: 'POST', body: { name: 'Timers', memberIds: [U.bob.id] } })).json.data.conversation;
  assert.equal((await T.api(`/conversations/${g.id}/disappearing`, U.bob.cookie, { method: 'PUT', body: { seconds: 604800 } })).status, 403);
  assert.equal((await T.api(`/conversations/${g.id}/disappearing`, U.alice.cookie, { method: 'PUT', body: { seconds: 604800 } })).status, 200);
});

test('BullMQ sweeper removes expired messages on its own schedule', { skip: skip || (!REDIS && 'TEST_REDIS_URL not set') }, async () => {
  const { startJobs } = await import('../src/jobs/index.js');
  const jobs = await startJobs();
  try {
    assert.equal(jobs.mode, 'bullmq');
    const m = (await send(sa, dm, { text: 'bye' })).data.message;
    await Message.updateOne({ _id: m.id }, { expiresAt: new Date(Date.now() - 1000) });
    const gone = wait(sb, 'message:expired', 8000, (e) => e.messageIds.includes(m.id));
    await gone;
    assert.equal(await Message.findById(m.id), null);
  } finally { await jobs.stop(); }
});
