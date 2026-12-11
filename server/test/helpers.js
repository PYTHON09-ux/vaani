import http from 'node:http';
import mongoose from 'mongoose';
import { io as connect } from 'socket.io-client';

export const uid = () => `cid_${Math.random().toString(36).slice(2)}${Date.now()}`;

export const wait = (socket, evt, ms = 3000, pred = () => true) =>
  new Promise((res, rej) => {
    const t = setTimeout(() => { socket.off(evt, h); rej(new Error(`timeout waiting for ${evt}`)); }, ms);
    const h = (d) => { if (pred(d)) { clearTimeout(t); socket.off(evt, h); res(d); } };
    socket.on(evt, h);
  });
export const quiet = (socket, evt, ms = 400) => new Promise((res, rej) => { const f = () => rej(new Error(`unexpected ${evt}`)); socket.once(evt, f); setTimeout(() => { socket.off(evt, f); res(); }, ms); });
export const emit = (socket, evt, payload) => new Promise((res) => socket.timeout(4000).emit(evt, payload, (err, r) => res(err ? { ok: false, error: { code: 'TIMEOUT' } } : r)));

// Boots the real app (HTTP + Socket.IO) against TEST_MONGODB_URI and returns helpers + seeded users.
export async function boot(dbSuffix, names = ['alice', 'bob', 'carol', 'dave', 'eve']) {
  process.env.MONGODB_URI = process.env.TEST_MONGODB_URI.replace(/(\/[^/?]+)(\?|$)/, `$1_${dbSuffix}$2`);
  process.env.OTP_HMAC_SECRET = 'z'.repeat(48);
  process.env.NODE_ENV = 'test';
  process.env.CLIENT_ORIGIN = 'http://localhost:5173';
  process.env.STORAGE_LOCAL_DIR = `/tmp/vaani-test-uploads-${dbSuffix}`;
  const { connectDb } = await import('../src/config/db.js');
  const { createApp } = await import('../src/app.js');
  const { attachSocketServer } = await import('../src/sockets/index.js');
  const { User } = await import('../src/models/User.js');
  const { createSession } = await import('../src/services/session.service.js');
  const { seedStickers } = await import('../src/services/sticker.service.js');
  await connectDb();
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((m) => m.init().catch((e) => { if (!/expireAfterSeconds/.test(e.message)) throw e; }))); // FerretDB lacks TTL indexes
  await seedStickers();

  const server = http.createServer(createApp());
  attachSocketServer(server);
  await new Promise((r) => server.listen(0, r));
  const host = `http://127.0.0.1:${server.address().port}`;
  const base = `${host}/api`;
  const sockets = [];

  const users = {};
  for (const n of names) {
    const user = await User.create({ email: `${n}@example.com`, emailVerifiedAt: new Date(), username: n, displayName: n[0].toUpperCase() + n.slice(1), status: 'active' });
    const s = await createSession({ userId: user._id, deviceId: 'd'.repeat(24), ip: '1.2.3.4', userAgent: 'Mozilla/5.0 Chrome/120 Linux' });
    users[n] = { user, id: user._id.toString(), cookie: `vaani_sid=${s.token}`, session: s.session };
  }

  const api = async (path, cookie, { method = 'GET', body } = {}) => {
    const c = await fetch(`${base}/auth/csrf`);
    const tok = (await c.json()).data.csrfToken;
    const csrfCookie = c.headers.getSetCookie().map((x) => x.split(';')[0]).join('; ');
    const res = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', 'x-csrf-token': tok, cookie: `${cookie}; ${csrfCookie}` }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json() };
  };
  const open = async (cookie) => {
    const s = connect(host, { extraHeaders: { cookie, origin: 'http://localhost:5173' }, transports: ['websocket'], reconnection: false });
    sockets.push(s);
    await new Promise((res, rej) => { s.on('connect', res); s.on('connect_error', rej); });
    return s;
  };
  const close = async () => {
    sockets.forEach((s) => s.close());
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    await mongoose.disconnect();
  };
  return { users, api, open, close, host, base };
}
