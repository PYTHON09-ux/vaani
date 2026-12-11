// Drives the REAL client state code (chatSlice + realtime) against the REAL server, in Node, so a
// mismatch between event payloads and reducers shows up here instead of in a browser.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io as connect } from 'socket.io-client';
import { boot, emit, uid } from './helpers.js';

const skip = !process.env.TEST_MONGODB_URI && 'TEST_MONGODB_URI not set';
let T, U, store, stopRealtime, bob, chat, Message;
const jar = new Map();

const until = async (fn, ms = 4000, label = 'condition') => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return; await new Promise((r) => setTimeout(r, 25)); }
  throw new Error(`timed out waiting for ${label}`);
};
const S = () => store.getState().chat;

before(async () => {
  if (skip) return;
  T = await boot('contract'); U = T.users;
  Message = (await import('../src/models/Message.js')).Message;

  // Make the client's relative fetch('/api/...') talk to the test server as Alice, keeping its cookie jar.
  const realFetch = globalThis.fetch;
  jar.set('vaani_sid', U.alice.cookie.split('=')[1]);
  globalThis.fetch = async (url, init = {}) => {
    if (!(typeof url === 'string' && url.startsWith('/'))) return realFetch(url, init); // only the client's relative URLs act as Alice
    const target = T.host + url;
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await realFetch(target, { ...init, headers: { ...(init.headers ?? {}), cookie } });
    for (const c of res.headers.getSetCookie?.() ?? []) { const [kv] = c.split(';'); const i = kv.indexOf('='); jar.set(kv.slice(0, i), kv.slice(i + 1)); }
    return res;
  };

  const { configureStore } = await import('@reduxjs/toolkit');
  const auth = (await import('../../client/src/features/auth/authSlice.js')).default;
  chat = await import('../../client/src/features/chat/chatSlice.js');
  const { startRealtime } = await import('../../client/src/features/chat/realtime.js');
  store = configureStore({ reducer: { auth, chat: chat.default } });
  store.dispatch({ type: 'auth/bootstrap/fulfilled', payload: { id: U.alice.id, status: 'active', displayName: 'Alice' } });
  stopRealtime = startRealtime(store, U.alice.id, [T.host, { extraHeaders: { cookie: U.alice.cookie, origin: 'http://localhost:5173' }, transports: ['websocket'], withCredentials: false }]);
  await until(() => S().connected, 4000, 'client socket connection');

  bob = connect(T.host, { extraHeaders: { cookie: U.bob.cookie, origin: 'http://localhost:5173' }, transports: ['websocket'], reconnection: false });
  await new Promise((res, rej) => { bob.on('connect', res); bob.on('connect_error', rej); });
});
after(async () => {
  if (skip) return;
  bob.close(); aliceSock?.close(); stopRealtime();
  await T.close();
});

let gid;
test('a group created by someone else appears in the client with members, roles and no unread from system notices', { skip }, async () => {
  const r = await T.api('/groups', U.bob.cookie, { method: 'POST', body: { name: 'Contract Crew', memberIds: [U.alice.id] } });
  gid = r.json.data.conversation.id;
  await until(() => S().conversations[gid]?.type === 'group' && S().members[gid]?.length === 2, 4000, 'group + members in store');
  assert.equal(S().conversations[gid].title, 'Contract Crew');
  assert.equal(S().conversations[gid].group.myRole, 'member');
  assert.deepEqual(S().members[gid].map((m) => m.role), ['owner', 'member']);
  assert.equal(S().conversations[gid].unreadCount, 0, 'system messages are never unread');
  assert.equal(S().order[0], gid);
});

test('incoming message: unread count, group preview with sender name, typing, then optimistic send reconciles without duplicates', { skip }, async () => {
  await store.dispatch(chat.loadHistory({ conversationId: gid }));
  bob.emit('typing:start', { conversationId: gid });
  await until(() => Object.values(S().typing[gid] ?? {}).some((u) => u > Date.now()), 3000, 'typing state');

  const ack = await emit(bob, 'message:send', { conversationId: gid, clientId: uid(), text: 'Hello Alice' });
  assert.ok(ack.ok);
  await until(() => S().conversations[gid].unreadCount === 1, 3000, 'unread=1');
  assert.deepEqual(Object.values(S().typing[gid]).map((u) => u > Date.now()), [false], 'a new message clears typing');
  assert.equal(S().conversations[gid].lastMessage.text, 'Hello Alice');
  assert.equal(S().conversations[gid].lastMessage.senderName, 'Bob');

  await store.dispatch(chat.sendMessage({ conversationId: gid, text: 'Hi Bob' }));
  const mine = S().messages[gid].items.filter((m) => m.text === 'Hi Bob');
  assert.equal(mine.length, 1, 'ack + broadcast collapse into one message');
  assert.ok(!mine[0].id.startsWith('tmp_'), 'optimistic message was replaced by the server copy');
  assert.equal(mine[0].status, 'delivered', 'bob is online');
  assert.equal(S().conversations[gid].lastMessage.id, mine[0].id);

  // Bob reads → Alice's message becomes "read" via the server-computed statuses.
  const upTo = mine[0].id;
  await emit(bob, 'message:read', { conversationId: gid, upToMessageId: upTo });
  await until(() => S().messages[gid].items.find((m) => m.id === upTo).status === 'read', 3000, 'read receipt');

  // Alice reads Bob's message → unread resets via the server's authoritative count.
  const bobMsg = S().messages[gid].items.find((m) => m.text === 'Hello Alice');
  await emit(await aliceRaw(), 'message:read', { conversationId: gid, upToMessageId: bobMsg.id }); // other device of Alice
  await until(() => S().conversations[gid].unreadCount === 0, 3000, 'unread reset from another device');
});

let aliceSock;
async function aliceRaw() {
  aliceSock ??= await new Promise((res, rej) => { const s = connect(T.host, { extraHeaders: { cookie: U.alice.cookie, origin: 'http://localhost:5173' }, transports: ['websocket'], reconnection: false }); s.on('connect', () => res(s)); s.on('connect_error', rej); });
  return aliceSock;
}

test('stickers, attachments, edits, deletes, reactions and pins update the store from real payloads', { skip }, async () => {
  const lib = (await T.api('/stickers/library', U.bob.cookie)).json.data;
  const st = lib.packs[0].stickers[0];
  await emit(bob, 'message:send', { conversationId: gid, clientId: uid(), stickerId: st.id });
  await until(() => S().messages[gid].items.some((m) => m.type === 'sticker' && m.sticker?.id === st.id), 3000, 'sticker message');
  assert.equal(S().conversations[gid].lastMessage.text, 'Sticker');

  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(200, 1)]);
  const c = await T.api('/media/uploads', U.bob.cookie, { method: 'POST', body: { conversationId: gid, filename: 'pic.png', mimeType: 'image/png', size: png.length } });
  await fetch(T.host + c.json.data.upload.url, { method: 'PUT', headers: c.json.data.upload.headers, body: png });
  await T.api(`/media/uploads/${c.json.data.attachment.id}/complete`, U.bob.cookie, { method: 'POST' });
  const media = await emit(bob, 'message:send', { conversationId: gid, clientId: uid(), text: 'look', attachmentIds: [c.json.data.attachment.id] });
  await until(() => S().messages[gid].items.some((m) => m.id === media.data.message.id), 3000, 'media message');
  const m = S().messages[gid].items.find((x) => x.id === media.data.message.id);
  assert.deepEqual([m.attachments[0].kind, m.attachments[0].name], ['image', 'pic.png']);
  assert.equal(S().conversations[gid].lastMessage.text, '📷 Photo: look');

  await emit(bob, 'message:react', { messageId: m.id, emoji: '🔥' });
  await until(() => S().messages[gid].items.find((x) => x.id === m.id).reactions[0]?.emoji === '🔥', 3000, 'reaction');
  await emit(bob, 'message:edit', { messageId: m.id, text: 'look!' });
  await until(() => S().messages[gid].items.find((x) => x.id === m.id).text === 'look!', 3000, 'edit');
  assert.equal(S().conversations[gid].lastMessage.text, '📷 Photo: look!');

  await emit(bob, 'message:pin', { messageId: m.id, pinned: true });
  await until(() => S().pins[gid]?.length === 1 && S().messages[gid].items.find((x) => x.id === m.id).pinnedAt, 3000, 'pin');
  await emit(bob, 'message:delete', { messageId: m.id });
  await until(() => S().messages[gid].items.find((x) => x.id === m.id).deleted, 3000, 'delete');
  assert.equal(S().messages[gid].items.find((x) => x.id === m.id).attachments.length, 0);
  assert.equal(S().pins[gid].length, 0, 'deleted messages leave the pin list');
  assert.equal(S().conversations[gid].lastMessage.deleted, true);
});

test('retry reuses the clientId (no duplicate), history pagination merges, expiry removes messages from the store', { skip }, async () => {
  // simulate a failed send, then retry
  const clientId = 'retry-client-id-0001';
  store.dispatch(chat.pendingAdded({ id: `tmp_${clientId}`, clientId, conversationId: gid, senderId: U.alice.id, type: 'text', text: 'retry me', deleted: false, status: 'sending', createdAt: new Date().toISOString(), reactions: [], attachments: [], sticker: null, replyTo: null }));
  store.dispatch(chat.sendFailed({ conversationId: gid, clientId, error: 'offline' }));
  assert.equal(S().messages[gid].items.find((m) => m.clientId === clientId).status, 'failed');
  await store.dispatch(chat.retrySend({ conversationId: gid, clientId }));
  const copies = S().messages[gid].items.filter((m) => m.clientId === clientId);
  assert.equal(copies.length, 1);
  assert.ok(!copies[0].id.startsWith('tmp_'));

  // disappearing: server expires a message and the sweeper tells the client
  await T.api(`/conversations/${gid}/disappearing`, U.bob.cookie, { method: 'PUT', body: { seconds: 86400 } });
  await until(() => S().conversations[gid].disappearingSeconds === 86400, 3000, 'conversation:changed refetch');
  const ack = await emit(bob, 'message:send', { conversationId: gid, clientId: uid(), text: 'ephemeral' });
  await until(() => S().messages[gid].items.some((m) => m.id === ack.data.message.id), 3000, 'ephemeral message');
  assert.ok(S().messages[gid].items.find((m) => m.id === ack.data.message.id).expiresAt);
  await Message.updateOne({ _id: ack.data.message.id }, { expiresAt: new Date(Date.now() - 1000) });
  await (await import('../src/services/message.service.js')).sweepExpired();
  await until(() => !S().messages[gid].items.some((m) => m.id === ack.data.message.id), 3000, 'expired message dropped');

  // older history merges without duplicates
  for (let i = 0; i < 35; i++) await Message.create({ conversationId: gid, senderId: U.bob.user._id, clientId: uid(), text: `old ${i}`, createdAt: new Date(Date.now() - 1e7 + i), recipients: [U.alice.user._id] });
  await store.dispatch(chat.loadHistory({ conversationId: gid }));
  const first = S().messages[gid].items.find((m) => !m.id.startsWith('tmp_')).id;
  await store.dispatch(chat.loadHistory({ conversationId: gid, before: first }));
  const ids = S().messages[gid].items.map((m) => m.id);
  assert.equal(new Set(ids).size, ids.length, 'no duplicates after prepending a page');
});

test('being removed from a group drops it from the client', { skip }, async () => {
  await T.api(`/groups/${gid}/members/${U.alice.id}`, U.bob.cookie, { method: 'DELETE' });
  await until(() => !S().conversations[gid] && !S().messages[gid] && !S().order.includes(gid), 3000, 'conversation removed');
});
