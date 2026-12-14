import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './helpers.js';

const skip = !process.env.TEST_MONGODB_URI && 'TEST_MONGODB_URI not set';
let T, U, runDiagnostics, startFallbackSync;
before(async () => { if (skip) return; T = await boot('diag'); U = T.users; ({ runDiagnostics } = await import('../../client/src/services/diagnostics.js')); ({ startFallbackSync } = await import('../../client/src/features/chat/fallbackSync.js')); });
after(async () => { if (!skip) await T.close(); });

// Routes the client's relative URLs to the real test server, optionally overriding paths to simulate a broken proxy.
const via = (overrides = {}, cookie = '') => async (url, init = {}) => {
  const path = url.split('?')[0];
  if (overrides[path]) return overrides[path]();
  return fetch(T.host + url, { ...init, headers: { ...(init.headers ?? {}), cookie } });
};
const byId = (r) => Object.fromEntries(r.map((x) => [x.id, x]));
const html = () => new Response('<!doctype html><html><body>app</body></html>', { status: 200, headers: { 'content-type': 'text/html' } });

test('healthy deployment: every check passes against the real server', { skip }, async () => {
  const connected = { connected: true, io: { engine: { transport: { name: 'polling' } } } };
  const r = byId(await runDiagnostics({ fetchImpl: via({}, U.alice.cookie), origin: 'https://app.test', online: true, socket: connected }));
  assert.deepEqual(['network', 'api', 'session', 'handshake', 'socket'].map((k) => r[k].ok), [true, true, true, true, true]);
  assert.equal(r.socket.detail, 'connected via polling');
});

test('a Vercel rewrite that serves the web page instead of the backend is named precisely', { skip }, async () => {
  const r = byId(await runDiagnostics({ fetchImpl: via({ '/socket.io/': html }, U.alice.cookie), origin: 'https://app.test', online: true, socket: null }));
  assert.equal(r.handshake.ok, false);
  assert.match(r.handshake.hint, /socket\.io\/:path\*/);
  assert.equal(r.api.ok, true, 'the /api rewrite is fine, so the problem is isolated to sockets');
  const apiBroken = byId(await runDiagnostics({ fetchImpl: via({ '/api/health': html, '/api/auth/me': html }, ''), origin: 'x', online: true, socket: null }));
  assert.match(apiBroken.api.hint, /vercel\.json/);
});

test('backend down, signed out, offline and rejected-origin cases each give a distinct, actionable hint', { skip }, async () => {
  const down = byId(await runDiagnostics({ fetchImpl: async () => { throw new TypeError('Failed to fetch'); }, origin: 'x', online: true, socket: null }));
  assert.match(down.api.hint, /Railway/);
  const signedOut = byId(await runDiagnostics({ fetchImpl: via({}, ''), origin: 'x', online: true, socket: null }));
  assert.equal(signedOut.session.ok, false);
  assert.match(signedOut.session.hint, /Sign out and sign in/);
  const offline = byId(await runDiagnostics({ fetchImpl: via({}, U.alice.cookie), origin: 'x', online: false, socket: null }));
  assert.match(offline.network.hint, /Wi-Fi/);
  const origin = byId(await runDiagnostics({ fetchImpl: via({}, U.alice.cookie), origin: 'https://myapp.vercel.app', online: true, socket: { connected: false }, lastSocketError: 'FORBIDDEN_ORIGIN' }));
  assert.match(origin.socket.hint, /CLIENT_ORIGIN on Railway to exactly https:\/\/myapp\.vercel\.app/);
  const server5xx = byId(await runDiagnostics({ fetchImpl: via({ '/socket.io/': () => new Response('Bad Gateway', { status: 502 }) }, U.alice.cookie), origin: 'x', online: true, socket: null }));
  assert.match(server5xx.handshake.hint, /Railway logs/);
});

test('degraded mode: polls only while the socket is down, online and visible; stops on cleanup', { skip }, async () => {
  let connected = false, online = true, visible = true, calls = 0;
  const stop = startFallbackSync({ isConnected: () => connected, isOnline: () => online, isVisible: () => visible, refresh: () => { calls += 1; }, intervalMs: 20 });
  await new Promise((r) => setTimeout(r, 110));
  assert.ok(calls >= 3, `polled while disconnected (${calls})`);
  const during = calls;
  connected = true; await new Promise((r) => setTimeout(r, 80));
  assert.equal(calls, during, 'stops polling once the socket is up');
  connected = false; visible = false; await new Promise((r) => setTimeout(r, 80));
  assert.equal(calls, during, 'does not poll in a hidden tab');
  visible = true; online = false; await new Promise((r) => setTimeout(r, 80));
  assert.equal(calls, during, 'does not poll while offline');
  stop();
  online = true; await new Promise((r) => setTimeout(r, 80));
  assert.equal(calls, during, 'cleanup stops it for good');
});

test('direct-connection test: success explains how to enable it; CORS/typo/backend-down failures are told apart', { skip }, async () => {
  const go = (fetchImpl, directUrl) => runDiagnostics({ fetchImpl, origin: 'https://myapp.vercel.app', online: true, socket: null, directUrl, mode: 'proxy (long-polling)' }).then(byId);
  const ok = await go(async (url) => (url.startsWith('https://api.example.com/socket.io/') ? new Response('0{"sid":"abc"}') : via({}, U.alice.cookie)(url)), 'https://api.example.com/');
  assert.equal(ok.direct.ok, true);
  assert.match(ok.direct.hint, /VITE_SOCKET_URL=https:\/\/api\.example\.com/);
  assert.match(ok.direct.hint, /CLIENT_ORIGIN on Railway is https:\/\/myapp\.vercel\.app/);
  const blocked = await go(async (url) => { if (url.startsWith('https://api.example.com')) throw new TypeError('Failed to fetch'); return via({}, U.alice.cookie)(url); }, 'https://api.example.com');
  assert.equal(blocked.direct.ok, false);
  assert.match(blocked.direct.hint, /CLIENT_ORIGIN on Railway must be exactly https:\/\/myapp\.vercel\.app/);
  const frontend = await go(async (url) => (url.startsWith('https://other.example') ? html() : via({}, U.alice.cookie)(url)), 'https://other.example');
  assert.match(frontend.direct.hint, /not the frontend/);
  assert.equal((await go(via({}, U.alice.cookie), 'http://insecure.example')).direct.ok, false, 'http addresses are refused');
  assert.equal((await go(via({}, U.alice.cookie), undefined)).direct, undefined, 'no step when no address is given');
  const mode = await runDiagnostics({ fetchImpl: via({}, U.alice.cookie), origin: 'x', online: true, socket: { connected: true, io: { engine: { transport: { name: 'websocket' } } } }, mode: 'direct' });
  assert.equal(byId(mode).socket.detail, 'connected via websocket (direct mode)');
});
