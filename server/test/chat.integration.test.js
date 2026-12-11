// Needs a MongoDB: TEST_MONGODB_URI=mongodb://127.0.0.1:27017/vaani_test npm test
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import mongoose from 'mongoose';
import { io as connect } from 'socket.io-client';

const URI = process.env.TEST_MONGODB_URI && process.env.TEST_MONGODB_URI.replace(/(\/[^/?]+)(\?|$)/, '$1_chat$2'); // separate DB per test file (files run in parallel)
const skip = !URI && 'TEST_MONGODB_URI not set';

let base, server, A, B, C, cookieA, cookieB, cookieC, sessA, sessB;
const sockets = [];

const wait = (socket, evt, ms = 3000) =>
  new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(`timeout waiting for ${evt}`)), ms);
    socket.once(evt, (d) => { clearTimeout(t); res(d); });
  });
const quiet = (socket, evt, ms = 400) =>
  new Promise((res, rej) => { const f = () => rej(new Error(`unexpected ${evt}`)); socket.once(evt, f); setTimeout(() => { socket.off(evt, f); res(); }, ms); });
const emit = (socket, evt, payload) => new Promise((res) => socket.timeout(3000).emit(evt, payload, (err, r) => res(err ? { ok: false, error: { code: 'TIMEOUT' } } : r)));
const open = async (cookie) => {
  const s = connect(`http://127.0.0.1:${server.address().port}`, { extraHeaders: { cookie, origin: 'http://localhost:5173' }, transports: ['websocket'], reconnection: false });
  sockets.push(s);
  await new Promise((res, rej) => { s.on('connect', res); s.on('connect_error', rej); });
  return s;
};
const api = async (path, cookie, { method = 'GET', body } = {}) => {
  const c = await fetch(`${base}/auth/csrf`);
  const tok = (await c.json()).data.csrfToken;
  const csrfCookie = c.headers.getSetCookie().map((x) => x.split(';')[0]).join('; ');
  const res = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', 'x-csrf-token': tok, cookie: `${cookie}; ${csrfCookie}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json() };
};
const uid = () => `cid_${Math.random().toString(36).slice(2)}${Date.now()}`;

before(async () => {
  if (skip) return;
  process.env.MONGODB_URI = URI;
  process.env.OTP_HMAC_SECRET = 'z'.repeat(48);
  process.env.NODE_ENV = 'test';
  process.env.CLIENT_ORIGIN = 'http://localhost:5173';
  const { connectDb } = await import('../src/config/db.js');
  const { createApp } = await import('../src/app.js');
  const { attachSocketServer } = await import('../src/sockets/index.js');
  const { User } = await import('../src/models/User.js');
  const { createSession } = await import('../src/services/session.service.js');
  await connectDb();
  await mongoose.connection.dropDatabase();
  // FerretDB (used in the sandbox) lacks TTL indexes; real MongoDB has them. Ignore only that failure.
  await Promise.all(Object.values(mongoose.models).map((m) => m.init().catch((e) => { if (!/expireAfterSeconds/.test(e.message)) throw e; })));
  server = http.createServer(createApp());
  attachSocketServer(server);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}/api`;

  const mk = (n) => User.create({ email: `${n}@example.com`, emailVerifiedAt: new Date(), username: n, displayName: n.toUpperCase(), status: 'active' });
  [A, B, C] = await Promise.all([mk('alice'), mk('bob'), mk('carol')]);
  const login = async (u) => { const s = await createSession({ userId: u._id, deviceId: 'd'.repeat(24), ip: '1.2.3.4', userAgent: 'Mozilla/5.0 Chrome/120 Linux' }); return { cookie: `vaani_sid=${s.token}`, session: s.session }; };
  ({ cookie: cookieA, session: sessA } = await login(A));
  ({ cookie: cookieB, session: sessB } = await login(B));
  ({ cookie: cookieC } = await login(C));
});

after(async () => {
  if (skip) return;
  sockets.forEach((s) => s.close());
  server?.closeAllConnections?.();
  await new Promise((r) => server.close(r));
  await mongoose.disconnect();
});

test('socket auth rejects missing session and bad origin', { skip }, async () => {
  const s = connect(`http://127.0.0.1:${server.address().port}`, { transports: ['websocket'], reconnection: false });
  await assert.rejects(new Promise((res, rej) => { s.on('connect', res); s.on('connect_error', rej); }), /UNAUTHENTICATED/);
  s.close();
  const s2 = connect(`http://127.0.0.1:${server.address().port}`, { extraHeaders: { cookie: cookieA, origin: 'https://evil.example' }, transports: ['websocket'], reconnection: false });
  await assert.rejects(new Promise((res, rej) => { s2.on('connect', res); s2.on('connect_error', rej); }), /FORBIDDEN_ORIGIN/);
  s2.close();
});

let convoId, sa, sb;
test('search by username prefix never leaks email; creating a direct chat is idempotent', { skip }, async () => {
  const r = await api('/users/search?q=bo', cookieA);
  assert.equal(r.status, 200);
  assert.equal(r.json.data.users.length, 1);
  assert.equal(r.json.data.users[0].username, 'bob');
  assert.ok(!JSON.stringify(r.json).includes('example.com'));
  assert.equal((await api('/users/search?q=al', cookieA)).json.data.users.length, 0, 'self is excluded');

  const c1 = await api('/conversations', cookieA, { method: 'POST', body: { userId: B._id.toString() } });
  const c2 = await api('/conversations', cookieB, { method: 'POST', body: { userId: A._id.toString() } });
  assert.equal(c1.status, 200);
  assert.equal(c1.json.data.conversation.id, c2.json.data.conversation.id, 'same pair → same conversation');
  convoId = c1.json.data.conversation.id;
  assert.equal((await api('/conversations', cookieA, { method: 'POST', body: { userId: A._id.toString() } })).status, 400);
  assert.equal((await api('/conversations', cookieA)).json.data.conversations.length, 1);
});

test('real-time send → new/delivered, idempotent retry, typing, read receipts', { skip }, async () => {
  sa = await open(cookieA);
  sb = await open(cookieB);
  const incoming = wait(sb, 'message:new');
  const clientId = uid();
  const ack = await emit(sa, 'message:send', { conversationId: convoId, clientId, text: '  hello bob  ' });
  assert.ok(ack.ok, JSON.stringify(ack));
  assert.equal(ack.data.message.text, 'hello bob');
  assert.equal(ack.data.message.senderId, A._id.toString(), 'sender comes from the session');
  assert.equal(ack.data.message.status, 'delivered', 'bob is online');
  assert.equal((await incoming).message.id, ack.data.message.id);

  const noDup = quiet(sb, 'message:new');
  const again = await emit(sa, 'message:send', { conversationId: convoId, clientId, text: 'hello bob' });
  assert.equal(again.data.message.id, ack.data.message.id);
  await noDup;

  const typing = wait(sb, 'typing:start');
  await emit(sa, 'typing:start', { conversationId: convoId });
  assert.equal((await typing).userId, A._id.toString());

  const listB = await api('/conversations', cookieB);
  assert.equal(listB.json.data.conversations[0].unreadCount, 1);
  assert.equal(listB.json.data.conversations[0].peer.online, true);

  const readEvt = wait(sa, 'message:read');
  const r = await emit(sb, 'message:read', { conversationId: convoId, upToMessageId: ack.data.message.id });
  assert.equal(r.data.unreadCount, 0);
  assert.equal((await readEvt).upToMessageId, ack.data.message.id);
  const hist = await api(`/conversations/${convoId}/messages`, cookieA);
  assert.equal(hist.json.data.messages[0].status, 'read');
});

test('reply, react, edit (owner only), delete (content removed)', { skip }, async () => {
  const m1 = (await emit(sb, 'message:send', { conversationId: convoId, clientId: uid(), text: 'first' })).data.message;
  const m2 = await emit(sa, 'message:send', { conversationId: convoId, clientId: uid(), text: 'a reply', replyToId: m1.id });
  assert.equal(m2.data.message.replyTo.text, 'first');

  const reactEvt = wait(sb, 'message:react');
  const rr = await emit(sa, 'message:react', { messageId: m1.id, emoji: '👍' });
  assert.deepEqual(rr.data.reactions, [{ emoji: '👍', userIds: [A._id.toString()] }]);
  assert.equal((await reactEvt).reactions[0].emoji, '👍');
  assert.equal((await emit(sa, 'message:react', { messageId: m1.id, emoji: 'not-an-emoji' })).error.code, 'VALIDATION_ERROR');
  assert.deepEqual((await emit(sa, 'message:react', { messageId: m1.id, emoji: null })).data.reactions, []);

  assert.equal((await emit(sb, 'message:edit', { messageId: m2.data.message.id, text: 'hijack' })).error.code, 'FORBIDDEN');
  const editEvt = wait(sb, 'message:edit');
  const ed = await emit(sa, 'message:edit', { messageId: m2.data.message.id, text: 'edited reply' });
  assert.ok(ed.data.message.editedAt);
  assert.equal((await editEvt).message.text, 'edited reply');

  const delEvt = wait(sb, 'message:delete');
  assert.ok((await emit(sa, 'message:delete', { messageId: m2.data.message.id })).ok);
  await delEvt;
  const hist = (await api(`/conversations/${convoId}/messages`, cookieB)).json.data.messages;
  const deleted = hist.find((m) => m.id === m2.data.message.id);
  assert.equal(deleted.deleted, true);
  assert.equal(deleted.text, null);
  assert.equal((await emit(sa, 'message:edit', { messageId: deleted.id, text: 'x' })).error.code, 'ALREADY_DELETED');
});

test('non-members cannot read, send, react, or type into a conversation', { skip }, async () => {
  assert.equal((await api(`/conversations/${convoId}/messages`, cookieC)).status, 404);
  const sc = await open(cookieC);
  assert.equal((await emit(sc, 'message:send', { conversationId: convoId, clientId: uid(), text: 'intrude' })).error.code, 'NOT_FOUND');
  assert.equal((await emit(sc, 'typing:start', { conversationId: convoId })).error.code, 'NOT_FOUND');
  const any = (await api(`/conversations/${convoId}/messages`, cookieA)).json.data.messages[0];
  assert.equal((await emit(sc, 'message:react', { messageId: any.id, emoji: '🔥' })).error.code, 'NOT_FOUND');
  assert.equal((await emit(sc, 'message:send', { conversationId: convoId, clientId: uid(), text: 'x', senderId: A._id.toString() })).error.code, 'VALIDATION_ERROR', 'client-supplied identity fields are rejected');
  sc.close();
});

test('pagination walks history backwards without gaps or duplicates', { skip }, async () => {
  // Seed directly: sending 35 over the socket would (correctly) trip the per-socket rate limiter.
  const { Message } = await import('../src/models/Message.js');
  for (let i = 0; i < 35; i++) await Message.create({ conversationId: convoId, senderId: A._id, clientId: uid(), text: `bulk ${i}` });
  const p1 = (await api(`/conversations/${convoId}/messages?limit=20`, cookieA)).json.data;
  assert.equal(p1.messages.length, 20);
  assert.equal(p1.hasMore, true);
  const p2 = (await api(`/conversations/${convoId}/messages?limit=20&before=${p1.messages[0].id}`, cookieA)).json.data;
  const ids = new Set([...p1.messages, ...p2.messages].map((m) => m.id));
  assert.equal(ids.size, p1.messages.length + p2.messages.length);
  assert.ok(p2.messages.at(-1).id < p1.messages[0].id);
});

test('send rate limit: a flood is throttled with RATE_LIMITED, not dropped silently', { skip }, async () => {
  const s = await open(cookieC.replace(/^/, ''));
  const { Conversation } = await import('../src/models/Conversation.js');
  const { ConversationMember } = await import('../src/models/ConversationMember.js');
  const convo = await Conversation.create({ members: [C._id, B._id], directKey: [C._id, B._id].map(String).sort().join(':'), createdBy: C._id });
  await ConversationMember.insertMany([{ conversationId: convo._id, userId: C._id }, { conversationId: convo._id, userId: B._id }]);
  const results = await Promise.all(Array.from({ length: 40 }, () => emit(s, 'message:send', { conversationId: convo._id.toString(), clientId: uid(), text: 'spam' })));
  assert.ok(results.some((r) => r.ok), 'some pass');
  assert.ok(results.some((r) => r.error?.code === 'RATE_LIMITED'), 'excess is rejected explicitly');
  s.close();
});

test('offline recipient: sent → delivered on reconnect; presence updates; revoked session is disconnected', { skip }, async () => {
  const offline = wait(sa, 'presence:update');
  sb.close();
  const p = await offline;
  assert.equal(p.online, false);
  assert.ok(p.lastSeenAt);

  const ack = await emit(sa, 'message:send', { conversationId: convoId, clientId: uid(), text: 'while you were away' });
  assert.equal(ack.data.message.status, 'sent');

  const delivered = wait(sa, 'message:delivered');
  sb = await open(cookieB);
  assert.ok((await delivered).statuses.some((x) => x.id === ack.data.message.id && x.status === 'delivered'));

  const dropped = wait(sb, 'disconnect');
  const r = await api(`/devices/${sessB._id}`, cookieA, { method: 'DELETE' });
  assert.equal(r.status, 404, 'cannot revoke another user\'s session');
  const own = await api('/devices/logout-others', cookieB, { method: 'POST' });
  assert.equal(own.status, 200);
  const out = await api('/auth/logout', cookieB, { method: 'POST' });
  assert.equal(out.status, 200);
  await dropped;
  assert.equal((await api('/auth/me', cookieB)).status, 401);
});
