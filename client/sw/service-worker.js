/* Vaani service worker. Emitted to /sw.js at build time with a per-build id so every deploy produces a new
 * worker file (that is how browsers detect updates). Responsibilities:
 *  - app shell caching for offline start (NOT chat data: messages are never cached here, deliberately),
 *  - Web Push display, and call-notification actions,
 *  - update handling (waits for the page to ask before taking over). */
const BUILD = '__BUILD_ID__';
const SHELL_CACHE = `vaani-shell-${BUILD}`;
const ASSET_CACHE = 'vaani-assets-v1';
const SHELL_URLS = ['/', '/index.html', '/offline.html', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];
const MAX_ASSETS = 80;
const NAV_TIMEOUT_MS = 4000;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await Promise.all(SHELL_URLS.map((u) => cache.add(u).catch(() => {}))); // one missing file must not block install
  })());
  // No skipWaiting() here: a new version waits until the page tells us (see 'message'), so users are not
  // switched to new code in the middle of a call or while typing.
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith('vaani-shell-') && n !== SHELL_CACHE).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

const isAsset = (url) => url.pathname.startsWith('/assets/');
const isStaticShell = (url) => url.pathname === '/manifest.webmanifest' || url.pathname.startsWith('/icons/');

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i += 1) await cache.delete(keys[i]); // oldest first
}

async function navigate(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const res = await Promise.race([fetch(request), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), NAV_TIMEOUT_MS))]);
    if (res.ok && (res.headers.get('content-type') || '').includes('text/html')) cache.put('/index.html', res.clone()); // every app route serves the same shell
    return res;
  } catch {
    return (await cache.match('/index.html')) || (await cache.match('/offline.html')) || Response.error();
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(ASSET_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) { await cache.put(request, res.clone()); trim(ASSET_CACHE, MAX_ASSETS); }
  return res;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(request);
  const net = fetch(request).then((res) => { if (res.ok) cache.put(request, res.clone()); return res; }).catch(() => hit);
  return hit || net;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.get('range')) return; // media streaming and writes go straight to the network
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Never cache API responses, sockets, or signed media: they are private and short-lived.
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/')) return;
  if (request.mode === 'navigate') return event.respondWith(navigate(request));
  if (isAsset(url)) return event.respondWith(cacheFirst(request));
  if (isStaticShell(url) || url.pathname === '/offline.html') return event.respondWith(staleWhileRevalidate(request));
  return undefined;
});

// ---------------- Push ----------------
const GENERIC = { title: 'Vaani', body: 'New message', url: '/app', tag: 'vaani' };
const ICON = '/icons/icon-192.png', BADGE = '/icons/badge-72.png';

async function fetchPreview(p) {
  const q = new URLSearchParams({ kind: p.kind, conversationId: p.conversationId });
  if (p.messageId) q.set('messageId', p.messageId);
  if (p.callId) q.set('callId', p.callId);
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(`/api/notifications/preview?${q}`, { credentials: 'include', cache: 'no-store', signal: ctl.signal });
    if (res.status === 401) return { show: false }; // signed out on this browser: show nothing
    if (!res.ok) return null;
    return (await res.json()).data;
  } catch { return null; } finally { clearTimeout(t); }
}

// A push event must end with a visible notification or the browser shows its own "updated in the background"
// message. When there is nothing to show we display a silent one and immediately close it.
async function showNothing() {
  await self.registration.showNotification('Vaani', { tag: 'vaani-silent', silent: true });
  (await self.registration.getNotifications({ tag: 'vaani-silent' })).forEach((n) => n.close());
}

async function onPush(event) {
  let p = {};
  try { p = event.data ? event.data.json() : {}; } catch { /* malformed payload */ }
  if (p.v !== 1) return showNothing();

  if (p.kind === 'test') return self.registration.showNotification('Vaani', { body: 'Notifications are working on this device.', icon: ICON, badge: BADGE, tag: 'vaani-test' });

  // The app is open and visible: it already shows the message/call in-app.
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (windows.some((c) => c.visibilityState === 'visible')) return showNothing();

  let d = await fetchPreview(p);
  if (d === null) d = p.kind === 'call' ? { show: true, title: 'Incoming call', body: 'Open Vaani to answer', url: `/app/c/${p.conversationId}`, tag: `call-${p.callId}`, requireInteraction: true, callId: p.callId } : p.kind === 'missed_call' ? { show: true, title: 'Missed call', body: 'Open Vaani', url: '/app', tag: `missed-${p.callId}` } : { show: true, ...GENERIC }; // offline/slow: reveal nothing private
  if (!d.show) return showNothing();

  return self.registration.showNotification(d.title, {
    body: d.body, icon: ICON, badge: BADGE, tag: d.tag, renotify: p.kind === 'message', requireInteraction: !!d.requireInteraction,
    actions: d.actions, data: { url: d.url, kind: p.kind, callId: d.callId ?? p.callId ?? null },
  });
}
self.addEventListener('push', (event) => event.waitUntil(onPush(event)));

async function csrfPost(path) {
  const t = (await (await fetch('/api/auth/csrf', { credentials: 'include' })).json()).data.csrfToken;
  return fetch(path, { method: 'POST', credentials: 'include', headers: { 'X-CSRF-Token': t, 'Content-Type': 'application/json' }, body: '{}' });
}

async function onClick(event) {
  const n = event.notification;
  n.close();
  const { url = '/app', kind, callId } = n.data || {};
  if (event.action === 'decline' && callId) { await csrfPost(`/api/calls/${callId}/decline`).catch(() => {}); return undefined; }
  const target = new URL(url, self.location.origin).href;
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const existing = windows.find((c) => new URL(c.url).origin === self.location.origin);
  if (existing) { await existing.focus(); if (existing.navigate && existing.url !== target) await existing.navigate(target).catch(() => {}); return undefined; }
  void kind; // 'Answer' just opens the app: the browser requires a user gesture before it will grant the microphone
  return self.clients.openWindow(target);
}
self.addEventListener('notificationclick', (event) => event.waitUntil(onClick(event)));

// The browser rotated or expired our subscription: get a new one and tell the server.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    try {
      const cfg = (await (await fetch('/api/notifications/config', { credentials: 'include' })).json()).data;
      if (!cfg?.vapidPublicKey) return;
      const pad = '='.repeat((4 - (cfg.vapidPublicKey.length % 4)) % 4);
      const raw = atob((cfg.vapidPublicKey + pad).replace(/-/g, '+').replace(/_/g, '/'));
      const key = Uint8Array.from(raw, (c) => c.charCodeAt(0));
      const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      const t = (await (await fetch('/api/auth/csrf', { credentials: 'include' })).json()).data.csrfToken;
      await fetch('/api/notifications/subscriptions', { method: 'POST', credentials: 'include', headers: { 'X-CSRF-Token': t, 'Content-Type': 'application/json' }, body: JSON.stringify(sub.toJSON()) });
    } catch { /* the app re-syncs the subscription the next time it opens */ }
  })());
});
