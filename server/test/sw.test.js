// Runs the REAL service worker file in a sandbox with a mock browser environment (Cache API, clients, registration,
// fetch). It checks our logic; it does not prove a given browser's push/caching behaviour.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SRC = fs.readFileSync(new URL('../../client/sw/service-worker.js', import.meta.url), 'utf8').replaceAll('__BUILD_ID__', 'test1');
const ORIGIN = 'https://app.test';

function loadSW({ routes = {}, clientList = [], failing = false } = {}) {
  const listeners = {}, cacheStore = new Map(), shown = [], opened = [], fetched = [];
  const toUrl = (r) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).pathname;
  const mkCache = (name) => {
    if (!cacheStore.has(name)) cacheStore.set(name, new Map());
    const m = cacheStore.get(name);
    return {
      match: async (r) => m.get(toUrl(r))?.clone(), put: async (r, res) => { m.set(toUrl(r), res); },
      add: async (u) => { const res = await fetchMock(u); if (!res.ok) throw new Error('bad'); m.set(toUrl(u), res); },
      keys: async () => [...m.keys()].map((k) => ({ url: ORIGIN + k })), delete: async (r) => m.delete(toUrl(r)),
    };
  };
  const caches = { open: async (n) => mkCache(n), keys: async () => [...cacheStore.keys()], delete: async (n) => cacheStore.delete(n) };
  const fetchMock = async (req, init) => {
    const url = new URL(typeof req === 'string' ? req : req.url, ORIGIN);
    fetched.push({ path: url.pathname + url.search, method: init?.method ?? req.method ?? 'GET', headers: init?.headers });
    if (failing) throw new TypeError('network down');
    const h = routes[url.pathname];
    if (!h) return new Response('not found', { status: 404 });
    return typeof h === 'function' ? h(url, init) : new Response(h.body, { status: h.status ?? 200, headers: h.headers ?? {} });
  };
  const registration = {
    showNotification: async (title, o) => { shown.push({ title, ...o, closed: false, close() { this.closed = true; } }); },
    getNotifications: async ({ tag }) => shown.filter((n) => n.tag === tag),
    pushManager: { subscribe: async () => ({ toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'p', auth: 'a' } }) }) },
  };
  let skipped = false, claimed = false;
  const self = {
    addEventListener: (t, f) => { listeners[t] = f; }, location: { origin: ORIGIN }, registration,
    clients: { matchAll: async () => clientList, claim: async () => { claimed = true; }, openWindow: async (u) => { opened.push(u); } },
    skipWaiting: () => { skipped = true; },
  };
  const ctx = vm.createContext({ self, caches, fetch: fetchMock, Response, Request, URL, URLSearchParams, AbortController, setTimeout, clearTimeout, atob, Uint8Array, JSON, Promise, TypeError, Error, Object, Map });
  vm.runInContext(SRC, ctx);
  const dispatch = async (type, props = {}) => {
    const waits = []; let responded = null;
    const event = { ...props, waitUntil: (p) => waits.push(p), respondWith: (p) => { responded = Promise.resolve(p); } };
    listeners[type]?.(event);
    await Promise.all(waits);
    return { responded: responded ? await responded : null, intercepted: !!responded };
  };
  const req = (path, { mode = 'cors', method = 'GET', headers = {}, origin = ORIGIN } = {}) => ({ url: origin + path, method, mode, headers: { get: (k) => headers[k.toLowerCase()] ?? null } });
  const pushEvent = (payload) => ({ data: { json: () => { if (payload === 'bad') throw new Error('bad json'); return payload; } } });
  return { dispatch, req, shown, opened, fetched, cacheStore, caches, pushEvent, flags: { skipped: () => skipped, claimed: () => claimed } };
}
const html = { body: '<html>shell</html>', headers: { 'content-type': 'text/html' } };
const PREVIEW = '/api/notifications/preview';

test('install precaches the shell, tolerating a missing file; activate cleans only old shell caches', async () => {
  const w = loadSW({ routes: { '/': html, '/index.html': html, '/manifest.webmanifest': { body: '{}' } } }); // offline.html and icons are 404
  await w.dispatch('install');
  const shell = w.cacheStore.get('vaani-shell-test1');
  assert.ok(shell.has('/index.html') && shell.has('/manifest.webmanifest'));
  assert.ok(!shell.has('/offline.html'));
  assert.equal(w.flags.skipped(), false, 'a new version never takes over silently');
  w.cacheStore.set('vaani-shell-old', new Map()); w.cacheStore.set('vaani-assets-v1', new Map()); w.cacheStore.set('someone-elses', new Map());
  await w.dispatch('activate');
  assert.deepEqual([...w.cacheStore.keys()].sort(), ['someone-elses', 'vaani-assets-v1', 'vaani-shell-test1']);
  assert.equal(w.flags.claimed(), true);
  await w.dispatch('message', { data: { type: 'SKIP_WAITING' } });
  assert.equal(w.flags.skipped(), true, 'only on the page\'s request');
});

test('navigation: network first, cached shell when offline, offline page as the last resort', async () => {
  const online = loadSW({ routes: { '/app/c/1': html } });
  const r = await online.dispatch('fetch', { request: online.req('/app/c/1', { mode: 'navigate' }) });
  assert.equal(await r.responded.text(), '<html>shell</html>');
  assert.ok(online.cacheStore.get('vaani-shell-test1').has('/index.html'), 'the latest shell is remembered');

  const off = loadSW({ failing: true });
  off.cacheStore.set('vaani-shell-test1', new Map([['/index.html', new Response('cached shell', { headers: { 'content-type': 'text/html' } })]]));
  assert.equal(await (await off.dispatch('fetch', { request: off.req('/app/calls', { mode: 'navigate' }) })).responded.text(), 'cached shell');

  const empty = loadSW({ failing: true });
  empty.cacheStore.set('vaani-shell-test1', new Map([['/offline.html', new Response('offline page')]]));
  assert.equal(await (await empty.dispatch('fetch', { request: empty.req('/app', { mode: 'navigate' }) })).responded.text(), 'offline page');
});

test('private traffic is never intercepted or cached: API, sockets, writes, range requests, other origins', async () => {
  const w = loadSW({ routes: { '/api/conversations': { body: '{"secret":true}' } } });
  for (const r of [w.req('/api/conversations'), w.req('/socket.io/?EIO=4'), w.req('/api/x', { method: 'POST' }), w.req('/assets/v.mp4', { headers: { range: 'bytes=0-1' } }), w.req('/assets/a.js', { origin: 'https://cdn.other' })]) {
    assert.equal((await w.dispatch('fetch', { request: r })).intercepted, false, r.url);
  }
  assert.equal(w.cacheStore.size, 0, 'nothing was stored');
});

test('hashed assets are cache-first (second load makes no network request)', async () => {
  const w = loadSW({ routes: { '/assets/app-abc.js': { body: 'js', headers: { 'content-type': 'text/javascript' } } } });
  await w.dispatch('fetch', { request: w.req('/assets/app-abc.js') });
  const before = w.fetched.length;
  const again = await w.dispatch('fetch', { request: w.req('/assets/app-abc.js') });
  assert.equal(await again.responded.text(), 'js');
  assert.equal(w.fetched.length, before);
});

test('push: test notification, malformed payloads, and a visible app window suppress nothing unsafe', async () => {
  const w = loadSW();
  await w.dispatch('push', w.pushEvent({ v: 1, kind: 'test' }));
  assert.equal(w.shown.at(-1).body, 'Notifications are working on this device.');

  const n = w.shown.length;
  await w.dispatch('push', w.pushEvent('bad'));
  await w.dispatch('push', w.pushEvent({ v: 2, kind: 'message' }));
  assert.ok(w.shown.slice(n).every((x) => x.silent && x.closed), 'unknown payloads show nothing');

  const visible = loadSW({ clientList: [{ visibilityState: 'visible', url: ORIGIN + '/app' }], routes: { [PREVIEW]: { body: JSON.stringify({ data: { show: true, title: 'A', body: 'B', url: '/app', tag: 't' } }) } } });
  await visible.dispatch('push', visible.pushEvent({ v: 1, kind: 'message', conversationId: 'c', messageId: 'm' }));
  assert.ok(visible.shown.every((x) => x.silent && x.closed), 'no duplicate banner while the app is open');
  assert.equal(visible.fetched.length, 0, 'and no needless request');
});

test('push: content comes from the authenticated preview call; fetch failure degrades to a generic notice', async () => {
  const ok = loadSW({ routes: { [PREVIEW]: { body: JSON.stringify({ success: true, data: { show: true, title: 'Alice', body: 'See you at 6', url: '/app/c/9', tag: '9' } }) } } });
  await ok.dispatch('push', ok.pushEvent({ v: 1, kind: 'message', conversationId: '9', messageId: 'm1' }));
  const n = ok.shown.at(-1);
  assert.deepEqual([n.title, n.body, n.tag, n.data.url, n.renotify], ['Alice', 'See you at 6', '9', '/app/c/9', true]);
  const call = ok.fetched.find((f) => f.path.startsWith(PREVIEW));
  assert.match(call.path, /kind=message&conversationId=9&messageId=m1/);

  const down = loadSW({ failing: true });
  await down.dispatch('push', down.pushEvent({ v: 1, kind: 'message', conversationId: '9', messageId: 'm1' }));
  assert.deepEqual([down.shown.at(-1).title, down.shown.at(-1).body], ['Vaani', 'New message'], 'nothing private is shown when the preview cannot be fetched');

  const hidden = loadSW({ routes: { [PREVIEW]: { body: JSON.stringify({ data: { show: false } }) } } });
  await hidden.dispatch('push', hidden.pushEvent({ v: 1, kind: 'message', conversationId: '9', messageId: 'gone' }));
  assert.ok(hidden.shown.every((x) => x.silent && x.closed), 'deleted/expired/ended items leave no notification behind');

  const signedOut = loadSW({ routes: { [PREVIEW]: { status: 401, body: '{}' } } });
  await signedOut.dispatch('push', signedOut.pushEvent({ v: 1, kind: 'message', conversationId: '9', messageId: 'm' }));
  assert.ok(signedOut.shown.every((x) => x.silent && x.closed), 'a signed-out browser shows nothing');
});

test('call notifications: sticky, with Answer/Decline actions; decline posts with CSRF and opens nothing', async () => {
  const preview = { data: { show: true, title: 'Incoming call', body: 'Video call', url: '/app/c/9?call=k1', tag: 'call-k1', requireInteraction: true, callId: 'k1', actions: [{ action: 'accept', title: 'Answer' }, { action: 'decline', title: 'Decline' }] } };
  const posts = [];
  const w = loadSW({ routes: {
    [PREVIEW]: { body: JSON.stringify(preview) },
    '/api/auth/csrf': { body: JSON.stringify({ data: { csrfToken: 'tok123' } }) },
    '/api/calls/k1/decline': (url, init) => { posts.push(init); return new Response('{}'); },
  } });
  await w.dispatch('push', w.pushEvent({ v: 1, kind: 'call', conversationId: '9', callId: 'k1' }));
  const n = w.shown.at(-1);
  assert.deepEqual([n.requireInteraction, n.actions.map((a) => a.action), n.data.callId], [true, ['accept', 'decline'], 'k1']);

  let closed = false;
  await w.dispatch('notificationclick', { action: 'decline', notification: { data: n.data, close: () => { closed = true; } } });
  assert.ok(closed);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].method, 'POST');
  assert.equal(posts[0].headers['X-CSRF-Token'], 'tok123');
  assert.equal(posts[0].credentials, 'include');
  assert.equal(w.opened.length, 0, 'declining does not open the app');

  const missed = loadSW({ failing: true });
  await missed.dispatch('push', missed.pushEvent({ v: 1, kind: 'call', conversationId: '9', callId: 'k1' }));
  assert.equal(missed.shown.at(-1).title, 'Incoming call', 'still rings when the preview cannot be fetched');
});

test('clicking a notification focuses an open window or opens one at the right page', async () => {
  const w = loadSW();
  await w.dispatch('notificationclick', { action: '', notification: { data: { url: '/app/c/9' }, close() {} } });
  assert.deepEqual(w.opened, [`${ORIGIN}/app/c/9`]);

  let focused = false, navigated = null;
  const open = loadSW({ clientList: [{ url: `${ORIGIN}/app/calls`, visibilityState: 'hidden', focus: async () => { focused = true; }, navigate: async (u) => { navigated = u; } }] });
  await open.dispatch('notificationclick', { action: 'accept', notification: { data: { url: '/app/c/9?call=k1', callId: 'k1', kind: 'call' }, close() {} } });
  assert.deepEqual([focused, navigated, open.opened.length], [true, `${ORIGIN}/app/c/9?call=k1`, 0]);
});

test('pushsubscriptionchange re-subscribes and tells the server', async () => {
  const posts = [];
  const w = loadSW({ routes: {
    '/api/notifications/config': { body: JSON.stringify({ data: { vapidPublicKey: 'BPublicKey-_abc' } }) },
    '/api/auth/csrf': { body: JSON.stringify({ data: { csrfToken: 'tok' } }) },
    '/api/notifications/subscriptions': (u, init) => { posts.push(JSON.parse(init.body)); return new Response('{}', { status: 201 }); },
  } });
  await w.dispatch('pushsubscriptionchange');
  assert.equal(posts[0].endpoint, 'https://fcm.googleapis.com/x');
});
