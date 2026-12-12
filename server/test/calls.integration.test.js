import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { boot, emit, wait, quiet } from './helpers.js';

Object.assign(process.env, { CALL_RING_TIMEOUT_MS: '1500', CALL_DISCONNECT_GRACE_MS: '500', TURN_URLS: 'turn:turn.example.com:3478,turns:turn.example.com:5349', TURN_SECRET: 'turn-shared-secret', TURN_TTL_SECONDS: '600' });
const skip = !process.env.TEST_MONGODB_URI && 'TEST_MONGODB_URI not set';
let T, U, s = {}, dmAB, dmCB;

before(async () => {
  if (skip) return;
  T = await boot('calls'); U = T.users;
  dmAB = (await T.api('/conversations', U.alice.cookie, { method: 'POST', body: { userId: U.bob.id } })).json.data.conversation.id;
  dmCB = (await T.api('/conversations', U.carol.cookie, { method: 'POST', body: { userId: U.bob.id } })).json.data.conversation.id;
  s.a = await T.open(U.alice.cookie); s.b = await T.open(U.bob.cookie); s.c = await T.open(U.carol.cookie);
});
after(async () => { if (!skip) await T.close(); });

const invite = (sock, conversationId, video = false) => emit(sock, 'call:invite', { conversationId, video });
const sig = (sock, callId, kind, data = { sdp: 'x' }) => emit(sock, 'call:signal', { callId, kind, data });
const history = async (who) => (await T.api('/calls', U[who].cookie)).json.data.calls;
const chatKinds = async (who, convo) => (await T.api(`/conversations/${convo}/messages?limit=50`, U[who].cookie)).json.data.messages.filter((m) => m.type === 'system').map((m) => m.system.kind);

test('ICE servers: STUN plus short-lived TURN credentials minted from the shared secret; auth required', { skip }, async () => {
  const r = await T.api('/calls/ice-servers', U.alice.cookie);
  const { iceServers, relayAvailable } = r.json.data;
  assert.equal(relayAvailable, true);
  assert.match(iceServers[0].urls[0], /^stun:/);
  const turn = iceServers[1];
  assert.deepEqual(turn.urls, ['turn:turn.example.com:3478', 'turns:turn.example.com:5349']);
  const [exp, uid] = turn.username.split(':');
  assert.equal(uid, U.alice.id);
  assert.ok(Number(exp) > Date.now() / 1000 && Number(exp) <= Date.now() / 1000 + 601, 'credential expires within the TTL');
  assert.equal(turn.credential, crypto.createHmac('sha1', 'turn-shared-secret').update(turn.username).digest('base64'));
  assert.ok(!JSON.stringify(r.json).includes('turn-shared-secret'), 'the secret itself is never sent');
  assert.equal((await fetch(`${T.base}/calls/ice-servers`)).status, 401);
});

test('happy path: invite → ring → accept → signaling relay → hang up, with history and chat log', { skip }, async () => {
  const incoming = wait(s.b, 'call:incoming');
  const ack = await invite(s.a, dmAB, true);
  assert.ok(ack.ok, JSON.stringify(ack));
  const inc = await incoming;
  assert.deepEqual([inc.callId, inc.video, inc.caller.username], [ack.data.callId, true, 'alice']);
  assert.ok(!JSON.stringify(inc).includes('example.com'), 'no email in call events');
  const callId = ack.data.callId;

  assert.equal((await sig(s.a, callId, 'offer')).error.code, 'INVALID_STATE', 'no signaling before the callee answers');
  assert.equal((await emit(s.a, 'call:accept', { callId })).error.code, 'INVALID_STATE', 'the caller cannot answer their own call');

  const accepted = wait(s.a, 'call:accepted');
  assert.ok((await emit(s.b, 'call:accept', { callId })).ok);
  assert.equal((await accepted).callId, callId);
  assert.equal((await emit(s.b, 'call:accept', { callId })).error.code, 'INVALID_STATE', 'cannot accept twice');

  const offer = wait(s.b, 'call:signal');
  await sig(s.a, callId, 'offer', { type: 'offer', sdp: 'v=0...' });
  assert.deepEqual(await offer, { callId, kind: 'offer', data: { type: 'offer', sdp: 'v=0...' } });
  const answer = wait(s.a, 'call:signal');
  await sig(s.b, callId, 'answer', { type: 'answer', sdp: 'v=0...' });
  assert.equal((await answer).kind, 'answer');
  const ice = wait(s.b, 'call:signal');
  await sig(s.a, callId, 'ice', { candidate: 'candidate:1 1 udp ...', sdpMid: '0' });
  assert.equal((await ice).data.sdpMid, '0');
  const media = wait(s.a, 'call:media');
  await emit(s.b, 'call:media', { callId, audio: false, video: true });
  assert.deepEqual(await media, { callId, audio: false, video: true });

  await new Promise((r) => setTimeout(r, 1100));
  const endedA = wait(s.a, 'call:ended'); const endedB = wait(s.b, 'call:ended');
  assert.ok((await emit(s.a, 'call:end', { callId })).ok);
  const [ea, eb] = await Promise.all([endedA, endedB]);
  assert.equal(ea.reason, 'hangup');
  assert.ok(eb.durationSec >= 1);
  assert.equal((await emit(s.a, 'call:end', { callId })).error.code, 'CALL_NOT_FOUND', 'ending twice is a no-op error');
  assert.equal((await sig(s.a, callId, 'ice')).error.code, 'CALL_NOT_FOUND', 'no signaling after the call ended');

  const [ha, hb] = [(await history('alice'))[0], (await history('bob'))[0]];
  assert.deepEqual([ha.direction, ha.status, ha.video, ha.peer.username], ['outgoing', 'ended', true, 'bob']);
  assert.deepEqual([hb.direction, hb.peer.username], ['incoming', 'alice']);
  assert.ok(ha.durationSec >= 1);
  assert.ok((await chatKinds('bob', dmAB)).includes('call_ended'));
  assert.equal((await chatKinds('bob', dmAB)).filter((k) => k === 'call_ended').length, 1, 'logged once');
});

test('authorization: outsiders, group chats, wrong roles and malformed signals are rejected', { skip }, async () => {
  const group = (await T.api('/groups', U.alice.cookie, { method: 'POST', body: { name: 'G', memberIds: [U.bob.id] } })).json.data.conversation;
  assert.equal((await invite(s.a, group.id)).error.code, 'NOT_SUPPORTED');
  assert.equal((await invite(s.c, dmAB)).error.code, 'NOT_FOUND', 'non-members cannot call into a conversation');
  assert.equal((await emit(s.a, 'call:invite', { conversationId: dmAB, video: false, callee: U.carol.id })).error.code, 'VALIDATION_ERROR', 'the callee is never taken from the client');

  const ring = wait(s.b, 'call:incoming');
  const ack = await invite(s.a, dmAB);
  const callId = ack.data.callId;
  await ring;
  assert.equal((await emit(s.c, 'call:accept', { callId })).error.code, 'CALL_NOT_FOUND', 'a stranger cannot answer');
  assert.equal((await emit(s.c, 'call:end', { callId })).error.code, 'CALL_NOT_FOUND');
  await emit(s.b, 'call:accept', { callId });
  assert.equal((await sig(s.c, callId, 'offer')).error.code, 'CALL_NOT_FOUND', 'a stranger cannot inject signaling');
  assert.equal((await emit(s.a, 'call:signal', { callId, kind: 'bogus', data: {} })).error.code, 'VALIDATION_ERROR');
  assert.equal((await sig(s.a, callId, 'offer', { sdp: 'x'.repeat(25_000) })).error.code, 'VALIDATION_ERROR', 'oversized signal');
  assert.equal((await invite(s.a, dmAB)).error.code, 'ALREADY_IN_CALL');
  await emit(s.a, 'call:end', { callId });
});

test('busy callee is not rung; both sides get a log entry', { skip }, async () => {
  const ring = wait(s.b, 'call:incoming');
  const ack = await invite(s.a, dmAB);
  await ring;
  const noRing = quiet(s.b, 'call:incoming', 500);
  const busy = await invite(s.c, dmCB);
  assert.equal(busy.error.code, 'BUSY');
  await noRing;
  assert.equal((await history('carol'))[0].status, 'busy');
  assert.ok((await chatKinds('bob', dmCB)).includes('call_missed'), 'bob sees he missed carol while on another call');
  await emit(s.a, 'call:end', { callId: ack.data.callId });
});

test('offline callee: not rung, logged as missed', { skip }, async () => {
  const dmAD = (await T.api('/conversations', U.alice.cookie, { method: 'POST', body: { userId: U.dave.id } })).json.data.conversation.id;
  const r = await invite(s.a, dmAD);
  assert.equal(r.error.code, 'UNAVAILABLE');
  assert.equal((await history('alice'))[0].status, 'missed');
  assert.ok((await chatKinds('alice', dmAD)).includes('call_missed'));
});

test('ring timeout, caller cancel and callee decline each end the call cleanly and free both users', { skip }, async () => {
  let a = await invite(s.a, dmAB);
  const t1 = wait(s.b, 'call:ended'); const t2 = wait(s.a, 'call:ended');
  assert.deepEqual([(await t1).reason, (await t2).reason], ['timeout', 'timeout']);
  assert.equal((await history('bob'))[0].status, 'missed');

  a = await invite(s.a, dmAB);
  const c1 = wait(s.b, 'call:ended', 3000, (e) => e.callId === a.data.callId);
  await emit(s.a, 'call:end', { callId: a.data.callId });
  assert.equal((await c1).reason, 'cancelled');

  a = await invite(s.a, dmAB);
  const d1 = wait(s.a, 'call:ended', 3000, (e) => e.callId === a.data.callId);
  await emit(s.b, 'call:reject', { callId: a.data.callId });
  assert.equal((await d1).reason, 'declined');
  assert.equal((await history('alice'))[0].status, 'declined');
  assert.ok((await chatKinds('alice', dmAB)).includes('call_declined'));
});

test('multi-device: every device rings, and the others stop when one answers', { skip }, async () => {
  const b2 = await T.open(U.bob.cookie);
  const rings = Promise.all([wait(s.b, 'call:incoming'), wait(b2, 'call:incoming')]);
  const a = await invite(s.a, dmAB);
  await rings;
  const stop = wait(b2, 'call:handled');
  await emit(s.b, 'call:accept', { callId: a.data.callId });
  assert.deepEqual(await stop, { callId: a.data.callId, outcome: 'accepted' });
  await emit(s.a, 'call:end', { callId: a.data.callId });
  b2.close();
});

test('network blips are tolerated, a real disconnect ends the call after the grace period', { skip }, async () => {
  const ring = wait(s.b, 'call:incoming');
  let a = await invite(s.a, dmAB);
  await ring;
  await emit(s.b, 'call:accept', { callId: a.data.callId });

  s.b.close();                              // blip: reconnect well inside the grace period
  await new Promise((r) => setTimeout(r, 100));
  s.b = await T.open(U.bob.cookie);
  const still = quiet(s.a, 'call:ended', 900);
  await still;                              // grace (500ms) elapsed and the call survived
  assert.ok((await emit(s.a, 'call:signal', { callId: a.data.callId, kind: 'ice', data: { candidate: 'c' } })).ok);

  const ended = wait(s.a, 'call:ended', 3000);
  s.b.close();                              // real disconnect: no reconnection
  assert.equal((await ended).reason, 'connection_lost');
  s.b = await T.open(U.bob.cookie);
  a = await invite(s.a, dmAB);              // both users are free again
  assert.ok(a.ok);
  await emit(s.a, 'call:end', { callId: a.data.callId });
});
