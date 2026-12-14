// Offline sending: the REAL client outbox + chat reducers + local storage layer against the REAL server.
import 'fake-indexeddb/auto';
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { io as connect } from 'socket.io-client';
import { boot, uid } from './helpers.js';

const skip = !process.env.TEST_MONGODB_URI && 'TEST_MONGODB_URI not set';
let T, U, chat, outbox, localStore, drafts, store, convo, stranger, net, raw;
const S = () => store.getState().chat;
const until = async (fn, ms = 4000, label = 'condition') => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return; await new Promise((r) => setTimeout(r, 15)); } throw new Error(`timed out: ${label}`); };
const serverMessages = async (who = 'alice', id = convo) => (await T.api(`/conversations/${id}/messages?limit=50`, U[who].cookie)).json.data.messages.filter((m) => m.type !== 'system');
const serverTexts = async (...texts) => (await serverMessages()).map((m) => m.text).filter((t) => texts.includes(t));
const mine = () => S().messages[convo]?.items ?? [];

before(async () => {
  if (skip) return;
  T = await boot('offline'); U = T.users;
  const { configureStore } = await import('@reduxjs/toolkit');
  const auth = (await import('../../client/src/features/auth/authSlice.js')).default;
  chat = await import('../../client/src/features/chat/chatSlice.js');
  ({ outbox } = await import('../../client/src/features/chat/outbox.js'));
  localStore = await import('../../client/src/utils/localStore.js');
  drafts = await import('../../client/src/features/chat/drafts.js');
  convo = (await T.api('/conversations', U.alice.cookie, { method: 'POST', body: { userId: U.bob.id } })).json.data.conversation.id;
  stranger = (await T.api('/conversations', U.bob.cookie, { method: 'POST', body: { userId: U.carol.id } })).json.data.conversation.id; // alice is not a member
  raw = connect(T.host, { extraHeaders: { cookie: U.alice.cookie, origin: 'http://localhost:5173' }, transports: ['websocket'], reconnection: false });
  await new Promise((res, rej) => { raw.on('connect', res); raw.on('connect_error', rej); });
  globalThis.__mk = () => configureStore({ reducer: { auth, chat: chat.default } });
});
after(async () => { if (skip) return; outbox.stop(); raw.close(); await T.close(); });

const startOutbox = (opts = {}) => {
  store = globalThis.__mk();
  store.dispatch({ type: 'auth/bootstrap/fulfilled', payload: { id: U.alice.id, status: 'active' } });
  store.dispatch(chat.setMe(U.alice.id));
  store.dispatch(chat.loadConversations.fulfilled([{ id: convo, type: 'direct', title: 'Bob', peer: { id: U.bob.id }, unreadCount: 0 }, { id: stranger, type: 'direct', title: 'x', peer: { id: U.carol.id }, unreadCount: 0 }]));
  outbox.start({
    dispatch: store.dispatch, userId: U.alice.id,
    actions: { messageReceived: chat.messageReceived, sendFailed: chat.sendFailed, sendQueued: chat.sendQueued, pendingAdded: chat.pendingAdded },
    connected: () => net.connected, online: () => net.online,
    ack: opts.ack ?? ((event, payload) => new Promise((res) => raw.timeout(3000).emit(event, payload, (e, r) => res(e ? { ok: false, error: { code: 'TIMEOUT' } } : r)))),
    http: async (path, { method, body }) => { const r = await T.api(path, U.alice.cookie, { method, body }); if (r.status >= 400) throw Object.assign(new Error(r.json.error.message), { code: r.json.error.code, status: r.status }); return r.json.data; },
    backoff: [30, 30, 30, 30],
  });
};
beforeEach(async () => { net = { connected: false, online: false }; await localStore.clearLocalData(); outbox.stop(); });

const send = (text, conversationId = convo) => store.dispatch(chat.sendMessage({ conversationId, text }));

test('IndexedDB store: CRUD, persistence across connections, clear', { skip }, async () => {
  const a = localStore.createIdbStore();
  await a.put('outbox', 'k1', { n: 1 }); await a.put('drafts', 'd1', { text: 'hi' });
  const b = localStore.createIdbStore(); // a second connection = a page reload
  assert.deepEqual(await b.get('outbox', 'k1'), { n: 1 });
  assert.deepEqual(await b.all('drafts'), [{ text: 'hi' }]);
  await b.del('outbox', 'k1');
  assert.equal(await a.get('outbox', 'k1'), undefined);
  await a.clear();
  assert.deepEqual(await b.all('drafts'), []);
  assert.equal(localStore.getStore().name, 'indexeddb', 'the app uses IndexedDB when available');
});

test('drafts: saved per user and conversation, cleared when empty or sent', { skip }, async () => {
  await drafts.saveDraft('u1', 'c1', 'half-written');
  await drafts.saveDraft('u2', 'c1', 'someone else');
  assert.equal(await drafts.loadDraft('u1', 'c1'), 'half-written');
  assert.equal(await drafts.loadDraft('u1', 'c2'), '');
  await drafts.saveDraft('u1', 'c1', '   ');
  assert.equal(await drafts.loadDraft('u1', 'c1'), '', 'blank drafts are removed');
  assert.equal(await drafts.loadDraft('u2', 'c1'), 'someone else');
  await drafts.clearDraft('u2', 'c1');
  assert.equal(await drafts.loadDraft('u2', 'c1'), '');
});

test('offline: messages are shown as queued, persisted, and delivered in order over HTTP when the network returns', { skip }, async () => {
  startOutbox();
  await send('one'); await send('two'); await send('three');
  assert.deepEqual(mine().map((m) => [m.text, m.status, m.queued]), [['one', 'sending', true], ['two', 'sending', true], ['three', 'sending', true]]);
  assert.equal((await localStore.getStore().all('outbox')).length, 3, 'written to local storage');
  assert.deepEqual(await serverTexts('one', 'two', 'three'), [], 'nothing reached the server while offline');

  net.online = true; // network is back, but the socket has not reconnected yet
  await outbox.poke();
  await until(() => mine().every((m) => !m.id.startsWith('tmp_')), 3000, 'all delivered');
  assert.deepEqual(await serverTexts('one', 'two', 'three'), ['one', 'two', 'three'], 'order preserved');
  assert.equal((await localStore.getStore().all('outbox')).length, 0);
  assert.equal(mine().length, 3, 'no duplicates on screen');
  assert.ok(mine().every((m) => m.status === 'sent' || m.status === 'delivered'));
});

test('connected: sends over the socket; a lost acknowledgement is retried without creating a duplicate', { skip }, async () => {
  net = { connected: true, online: true };
  let lose = true;
  startOutbox({ ack: (event, payload) => new Promise((res) => raw.timeout(3000).emit(event, payload, (e, r) => { if (lose) { lose = false; return res({ ok: false, error: { code: 'TIMEOUT' } }); } return res(e ? { ok: false, error: { code: 'TIMEOUT' } } : r); })) });
  await send('delivered once');
  await until(() => mine().length === 1 && !mine()[0].id.startsWith('tmp_'), 4000, 'retry after the lost ack');
  assert.equal((await serverMessages()).filter((m) => m.text === 'delivered once').length, 1, 'the server saw it twice but stored it once');
});

test('transient failures back off and recover on their own; permanent failures fail fast without blocking the queue', { skip }, async () => {
  startOutbox();
  await send('waits for network');
  assert.equal(mine()[0].queued, true);
  net.online = true; net.connected = false; // no manual poke: the backoff timer must pick it up
  await until(() => !mine()[0].id.startsWith('tmp_'), 3000, 'automatic retry');

  net.online = true;
  await send('doomed', stranger); // alice is not a member of that conversation
  await send('fine after the bad one');
  await until(() => S().messages[stranger]?.items[0].status === 'failed', 3000, 'permanent failure marked');
  await until(() => mine().some((m) => m.text === 'fine after the bad one' && !m.id.startsWith('tmp_')), 3000, 'queue not blocked');
  assert.equal((await localStore.getStore().all('outbox')).length, 0, 'a failed message is not retried forever');
  // the user can retry a failed message explicitly; it reuses the same clientId
  const failed = S().messages[stranger].items[0];
  await store.dispatch(chat.retrySend({ conversationId: stranger, clientId: failed.clientId }));
  await until(() => S().messages[stranger].items[0].status === 'failed', 3000, 'fails again, still not a member');
});

test('restart: messages written before closing the app are restored, shown, and sent; other users\' entries are ignored; sign-out wipes them', { skip }, async () => {
  startOutbox();
  await send('typed just before the battery died');
  assert.deepEqual(await serverTexts('typed just before the battery died'), []);
  await localStore.getStore().put('outbox', 'other-user-entry', { userId: U.bob.id, message: { clientId: 'x', conversationId: convo, text: 'not alice' }, payload: {}, createdAt: 1 });

  outbox.stop();                  // the app closes...
  net.online = true;
  startOutbox();                  // ...and reopens with a fresh in-memory store
  assert.equal(mine().length, 0);
  await outbox.restore();
  await until(() => mine().length === 1 && !mine()[0].id.startsWith('tmp_'), 3000, 'restored and delivered');
  assert.deepEqual(await serverTexts('typed just before the battery died'), ['typed just before the battery died']);
  assert.equal((await localStore.getStore().all('outbox')).length, 1, "bob's entry is untouched");

  await localStore.clearLocalData();
  assert.equal((await localStore.getStore().all('outbox')).length, 0, 'signing out leaves nothing behind');
});

test('a stalled socket (connected but never answering) falls back to HTTP immediately, with no duplicates', { skip }, async () => {
  net = { connected: true, online: true };
  let socketAttempts = 0;
  startOutbox({ ack: async () => { socketAttempts += 1; return { ok: false, error: { code: 'TIMEOUT' } }; } });
  await send('through a dead socket');
  await until(() => mine().length === 1 && !mine()[0].id.startsWith('tmp_'), 3000, 'delivered over HTTP');
  assert.equal(socketAttempts, 1, 'tried the socket once, then HTTP');
  assert.deepEqual(await serverTexts('through a dead socket'), ['through a dead socket']);
  assert.equal(mine()[0].queued, undefined, 'never shown as stuck');
});
