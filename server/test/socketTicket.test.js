import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io as connect } from 'socket.io-client';
import { boot, emit, uid, wait } from './helpers.js';

const skip = !process.env.TEST_MONGODB_URI && 'TEST_MONGODB_URI not set';
const ORIGIN = 'http://localhost:5173';
let T, U, createTicket;
const opened = [];
before(async () => { if (skip) return; T = await boot('ticket'); U = T.users; ({ createTicket } = await import('../src/services/socketTicket.js')); });
after(async () => { if (skip) return; opened.forEach((s) => s.close()); await T.close(); });

// A browser on the allowed site connecting straight to the API: no cookie, only the ticket in the CONNECT packet.
const direct = (auth, origin = ORIGIN) => new Promise((resolve) => {
  const s = connect(T.host, { transports: ['websocket'], reconnection: false, auth, ...(origin ? { extraHeaders: { origin } } : {}) });
  opened.push(s);
  s.on('connect', () => resolve({ s }));
  s.on('connect_error', (e) => { s.close(); resolve({ error: e.message }); });
});
const ticketFor = async (who) => (await T.api('/auth/socket-ticket', U[who].cookie, { method: 'POST' })).json.data.ticket;

test('a ticket from the authenticated API lets a cookie-less direct connection in, as the right user', { skip }, async () => {
  assert.equal((await fetch(`${T.base}/auth/socket-ticket`, { method: 'POST' })).status, 403, 'needs CSRF + session');
  const r = await T.api('/auth/socket-ticket', U.alice.cookie, { method: 'POST' });
  assert.equal(r.status, 200);
  assert.equal(r.json.data.expiresInSeconds, 60);
  const { s, error } = await direct({ ticket: r.json.data.ticket });
  assert.equal(error, undefined);
  const dm = (await T.api('/conversations', U.alice.cookie, { method: 'POST', body: { userId: U.bob.id } })).json.data.conversation.id;
  const bob = await T.open(U.bob.cookie);
  const got = wait(bob, 'message:new');
  const ack = await emit(s, 'message:send', { conversationId: dm, clientId: uid(), text: 'via direct connection' });
  assert.ok(ack.ok);
  assert.equal(ack.data.message.senderId, U.alice.id, 'identity comes from the ticket\'s session');
  assert.equal((await got).message.text, 'via direct connection');
  s.close(); bob.close();
});

test('tickets are single-use, short-lived, tamper-proof and die with the session', { skip }, async () => {
  const t = await ticketFor('bob');
  assert.equal((await direct({ ticket: t })).error, undefined, 'first use works');
  assert.equal((await direct({ ticket: t })).error, 'UNAUTHENTICATED', 'replay is refused');

  const expired = createTicket(U.bob.session._id, U.bob.user._id, -1000);
  assert.equal((await direct({ ticket: expired })).error, 'UNAUTHENTICATED');

  const good = await ticketFor('bob');
  const [body] = good.split('.');
  assert.equal((await direct({ ticket: `${body}.AAAA` })).error, 'UNAUTHENTICATED', 'bad signature');
  const forged = Buffer.from(JSON.stringify({ s: U.alice.session._id.toString(), u: U.alice.id, n: 'x', exp: Date.now() + 60000 })).toString('base64url');
  assert.equal((await direct({ ticket: `${forged}.${good.split('.')[1]}` })).error, 'UNAUTHENTICATED', 'cannot re-target a signed ticket');
  assert.equal((await direct({ ticket: 'garbage' })).error, 'UNAUTHENTICATED');
  assert.equal((await direct({ ticket: 123 })).error, 'UNAUTHENTICATED');

  const { createSession } = await import('../src/services/session.service.js');
  const sess = await createSession({ userId: U.carol.user._id, deviceId: 'g'.repeat(24), ip: '9.9.9.9', userAgent: 'Mozilla/5.0 Chrome/120 Linux' });
  const ct = (await T.api('/auth/socket-ticket', `vaani_sid=${sess.token}`, { method: 'POST' })).json.data.ticket;
  await T.api('/auth/logout', `vaani_sid=${sess.token}`, { method: 'POST' });
  assert.equal((await direct({ ticket: ct })).error, 'UNAUTHENTICATED', 'signing out invalidates outstanding tickets');
});

test('a ticket is only honoured from our own site', { skip }, async () => {
  assert.equal((await direct({ ticket: await ticketFor('alice') }, 'https://evil.example')).error, 'FORBIDDEN_ORIGIN');
  assert.equal((await direct({ ticket: await ticketFor('alice') }, null)).error, 'FORBIDDEN_ORIGIN', 'no Origin header, no ticket login');
  assert.equal((await direct({})).error, 'UNAUTHENTICATED', 'no ticket and no cookie');
});
