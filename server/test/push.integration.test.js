import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot, emit, uid, wait, quiet } from './helpers.js';

Object.assign(process.env, { VAPID_PUBLIC_KEY: 'BPublicKeyForTests', VAPID_PRIVATE_KEY: 'private-for-tests', CALL_RING_TIMEOUT_MS: '1200' });
const skip = !process.env.TEST_MONGODB_URI && 'TEST_MONGODB_URI not set';
let T, U, push, sent = [], behaviour = {}, sa, dmAB, dmAD;
const EP = (n) => `https://fcm.googleapis.com/fcm/send/${n}`;
const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };

before(async () => {
  if (skip) return;
  T = await boot('push'); U = T.users;
  push = await import('../src/services/push.service.js');
  push.setPushTransport(async (sub, body, opts) => {
    sent.push({ endpoint: sub.endpoint, body: JSON.parse(body), raw: body, opts });
    if (behaviour[sub.endpoint]) throw Object.assign(new Error('push failed'), { statusCode: behaviour[sub.endpoint] });
  });
  dmAB = (await T.api('/conversations', U.alice.cookie, { method: 'POST', body: { userId: U.bob.id } })).json.data.conversation.id;
  dmAD = (await T.api('/conversations', U.alice.cookie, { method: 'POST', body: { userId: U.dave.id } })).json.data.conversation.id;
  sa = await T.open(U.alice.cookie);
});
after(async () => { if (!skip) await T.close(); });
beforeEach(() => { sent = []; behaviour = {}; });

const sub = (who, n) => T.api('/notifications/subscriptions', U[who].cookie, { method: 'POST', body: { endpoint: EP(n), keys } });
const send = (convo, extra) => emit(sa, 'message:send', { conversationId: convo, clientId: uid(), ...extra });
const settle = () => new Promise((r) => setTimeout(r, 150)); // push is fire-and-forget
const preview = (who, q) => T.api(`/notifications/preview?${new URLSearchParams(q)}`, U[who].cookie);
const settings = (who, body) => T.api('/notifications/settings', U[who].cookie, { method: 'PUT', body });

test('config, validation and the push-service allowlist', { skip }, async () => {
  const cfg = (await T.api('/notifications/config', U.bob.cookie)).json.data;
  assert.deepEqual([cfg.pushAvailable, cfg.vapidPublicKey], [true, 'BPublicKeyForTests']);
  assert.ok(!JSON.stringify(cfg).includes('private-for-tests'));
  for (const bad of ['https://evil.example/push', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.com/x', 'https://127.0.0.1/x', 'not a url']) {
    assert.equal((await T.api('/notifications/subscriptions', U.bob.cookie, { method: 'POST', body: { endpoint: bad, keys } })).status, 400, bad);
  }
  assert.equal((await T.api('/notifications/subscriptions', U.bob.cookie, { method: 'POST', body: { endpoint: EP('x'), keys: { p256dh: 'short', auth: 'x' } } })).status, 400);
  assert.equal((await sub('bob', 'bob-1')).status, 201);
  assert.equal((await fetch(`${T.base}/notifications/config`)).status, 401);
  assert.deepEqual((await T.api('/notifications/settings', U.bob.cookie)).json.data.settings, { enabled: true, messages: true, groups: true, calls: true, preview: 'generic' }, 'private by default');
  assert.equal((await settings('bob', { preview: 'everything' })).status, 400);
});

test('an offline recipient is pushed an id-only payload; an online one is not', { skip }, async () => {
  const text = 'secret plans for tonight';
  const ack = await send(dmAB, { text });
  assert.ok(ack.ok);
  await settle();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].body, { v: 1, kind: 'message', conversationId: dmAB, messageId: ack.data.message.id, mention: false });
  assert.ok(!sent[0].raw.includes('secret') && !sent[0].raw.includes('Alice'), 'no plaintext and no names in the push payload');
  assert.equal(sent[0].opts.ttl, 24 * 3600);

  sent = [];
  const sb = await T.open(U.bob.cookie); // bob is now connected, so the in-app path handles it
  await send(dmAB, { text: 'second' });
  await settle();
  assert.equal(sent.length, 0);
  sb.close(); await settle();
});

test('what a notification may reveal is decided on the server, per the recipient\'s preview setting', { skip }, async () => {
  const m = (await send(dmAB, { text: 'meet at 6pm at the old fort' })).data.message;
  const q = { kind: 'message', conversationId: dmAB, messageId: m.id };
  assert.deepEqual((await preview('bob', q)).json.data, { show: true, title: 'Vaani', body: 'New message', url: '/app', tag: 'vaani' }, 'generic by default');
  await settings('bob', { preview: 'sender' });
  const s = (await preview('bob', q)).json.data;
  assert.deepEqual([s.title, s.body], ['Alice', 'New message']);
  await settings('bob', { preview: 'full' });
  const f = (await preview('bob', q)).json.data;
  assert.deepEqual([f.title, f.body, f.url], ['Alice', 'meet at 6pm at the old fort', `/app/c/${dmAB}`]);
  await settings('bob', { preview: 'none' });
  assert.equal((await preview('bob', q)).json.data.title, 'Vaani');
  assert.ok(!JSON.stringify((await preview('bob', q)).json.data).includes('fort'));
  await settings('bob', { preview: 'full' });

  assert.equal((await preview('eve', q)).json.data.show, false, 'non-members learn nothing');
  assert.equal((await preview('carol', q)).json.data.show, false);
  await emit(sa, 'message:delete', { messageId: m.id });
  assert.equal((await preview('bob', q)).json.data.show, false, 'deleted messages are not shown');
  await settings('bob', { preview: 'generic' });
  const media = (await send(dmAB, { text: 'ok' })).data.message;
  await settings('bob', { enabled: false });
  assert.equal((await preview('bob', { kind: 'message', conversationId: dmAB, messageId: media.id })).json.data.show, false, 'master switch off');
  await settings('bob', { enabled: true });
});

test('mute, per-type switches, group mentions and the master switch all suppress pushes correctly', { skip }, async () => {
  assert.equal((await T.api(`/conversations/${dmAB}/mute`, U.bob.cookie, { method: 'PUT', body: { duration: '8h' } })).json.data.conversation.mutedUntil !== null, true);
  await send(dmAB, { text: 'muted' }); await settle();
  assert.equal(sent.length, 0, 'muted conversation');
  await T.api(`/conversations/${dmAB}/mute`, U.bob.cookie, { method: 'PUT', body: { duration: 'off' } });
  await send(dmAB, { text: 'unmuted' }); await settle();
  assert.equal(sent.length, 1);
  assert.equal((await T.api(`/conversations/${dmAB}/mute`, U.eve.cookie, { method: 'PUT', body: { duration: '8h' } })).status, 404);
  assert.equal((await T.api(`/conversations/${dmAB}/mute`, U.bob.cookie, { method: 'PUT', body: { duration: '5m' } })).status, 400);

  sent = [];
  await settings('bob', { messages: false });
  await send(dmAB, { text: 'messages off' }); await settle();
  assert.equal(sent.length, 0);
  await settings('bob', { messages: true });

  const g = (await T.api('/groups', U.alice.cookie, { method: 'POST', body: { name: 'Crew', memberIds: [U.bob.id, U.carol.id] } })).json.data.conversation.id;
  await sub('carol', 'carol-1');
  sent = [];
  await settings('bob', { groups: false });
  await send(g, { text: 'hello everyone' }); await settle();
  assert.deepEqual(sent.map((x) => x.endpoint), [EP('carol-1')], 'bob has group notifications off');
  sent = [];
  await send(g, { text: 'hey @bob and @carol, look' }); await settle();
  assert.equal(sent.length, 2, 'a mention overrides the group switch');
  assert.equal(sent.find((x) => x.endpoint === EP('bob-1')).body.mention, true);
  sent = [];
  await settings('bob', { groups: true, enabled: false });
  await send(g, { text: '@bob really' }); await settle();
  assert.ok(!sent.some((x) => x.endpoint === EP('bob-1')), 'the master switch beats mentions');
  await settings('bob', { enabled: true });
});

test('dead subscriptions are removed; transient failures are counted, not fatal', { skip }, async () => {
  await sub('bob', 'bob-gone');
  behaviour[EP('bob-gone')] = 410;
  await send(dmAB, { text: 'one' }); await settle();
  const { PushSubscription } = await import('../src/models/PushSubscription.js');
  assert.equal(await PushSubscription.findOne({ endpoint: EP('bob-gone') }), null, '410 Gone deletes the subscription');
  assert.ok(await PushSubscription.findOne({ endpoint: EP('bob-1') }), 'other devices unaffected');
  behaviour[EP('bob-1')] = 500;
  await send(dmAB, { text: 'two' }); await settle();
  assert.equal((await PushSubscription.findOne({ endpoint: EP('bob-1') })).failures, 1);
  behaviour = {};
  await send(dmAB, { text: 'three' }); await settle();
  assert.equal((await PushSubscription.findOne({ endpoint: EP('bob-1') })).failures, 0, 'success resets the counter');
});

test('shared device: re-subscribing the same browser transfers it to the new user', { skip }, async () => {
  assert.equal((await sub('dave', 'bob-1')).status, 201);
  await send(dmAB, { text: 'for bob' }); await settle();
  assert.equal(sent.length, 0, 'bob no longer receives on a browser now signed in as dave');
  await T.api('/notifications/subscriptions', U.dave.cookie, { method: 'DELETE', body: { endpoint: EP('bob-1') } });
  await sub('bob', 'bob-1');
  await send(dmAB, { text: 'for bob again' }); await settle();
  assert.equal(sent.length, 1);
  await T.api('/notifications/subscriptions', U.eve.cookie, { method: 'DELETE', body: { endpoint: EP('bob-1') } }); // other users cannot remove it
  assert.equal(await (await import('../src/models/PushSubscription.js')).PushSubscription.countDocuments({ endpoint: EP('bob-1') }), 1);
});

test('signing out or revoking a device removes its subscriptions', { skip }, async () => {
  const { createSession } = await import('../src/services/session.service.js');
  const { PushSubscription } = await import('../src/models/PushSubscription.js');
  const second = await createSession({ userId: U.bob.user._id, deviceId: 'e'.repeat(24), ip: '2.2.2.2', userAgent: 'Mozilla/5.0 Firefox/120 Linux' });
  const cookie = `vaani_sid=${second.token}`;
  assert.equal((await T.api('/notifications/subscriptions', cookie, { method: 'POST', body: { endpoint: EP('bob-phone'), keys } })).status, 201);
  assert.equal((await T.api('/auth/logout', cookie, { method: 'POST' })).status, 200);
  assert.equal(await PushSubscription.findOne({ endpoint: EP('bob-phone') }), null);

  const third = await createSession({ userId: U.bob.user._id, deviceId: 'f'.repeat(24), ip: '3.3.3.3', userAgent: 'Mozilla/5.0 Safari/16 iPhone' });
  await T.api('/notifications/subscriptions', `vaani_sid=${third.token}`, { method: 'POST', body: { endpoint: EP('bob-iphone'), keys } });
  assert.equal((await T.api(`/devices/${third.session._id}`, U.bob.cookie, { method: 'DELETE' })).status, 200);
  assert.equal(await PushSubscription.findOne({ endpoint: EP('bob-iphone') }), null, 'revoking the device stops its notifications');
});

test('test notification and unsubscribe', { skip }, async () => {
  assert.equal((await T.api('/notifications/test', U.bob.cookie, { method: 'POST' })).json.data.delivered, 1);
  assert.deepEqual(sent.at(-1).body, { v: 1, kind: 'test' });
  await T.api('/notifications/subscriptions', U.bob.cookie, { method: 'DELETE', body: { endpoint: EP('bob-1') } });
  assert.equal((await T.api('/notifications/test', U.bob.cookie, { method: 'POST' })).json.data.delivered, 0);
  await sub('bob', 'bob-1');
});

test('calls: a push can ring an offline callee, who then gets the call on connect; decline works from the notification', { skip }, async () => {
  assert.equal((await T.api('/conversations', U.alice.cookie)).status, 200);
  const ack = await emit(sa, 'call:invite', { conversationId: dmAB, video: true });
  assert.ok(ack.ok, JSON.stringify(ack));
  assert.equal(ack.data.viaPush, true);
  await settle();
  const p = sent.find((x) => x.body.kind === 'call');
  assert.deepEqual(p.body, { v: 1, kind: 'call', conversationId: dmAB, callId: ack.data.callId });
  assert.equal(p.opts.urgency, 'high');

  // the notification's data endpoint shows the call only while it is ringing (generic setting: no caller name)
  const q = { kind: 'call', conversationId: dmAB, callId: ack.data.callId };
  const ringing = (await preview('bob', q)).json.data;
  assert.deepEqual([ringing.show, ringing.title, ringing.body, ringing.requireInteraction, ringing.actions.map((a) => a.action)], [true, 'Incoming call', 'Video call', true, ['accept', 'decline']]);
  await settings('bob', { preview: 'sender' });
  assert.equal((await preview('bob', q)).json.data.title, 'Alice is calling');
  await settings('bob', { preview: 'generic' });

  // opening the app from the notification connects the socket; the ringing call is replayed
  const incoming = new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('no replay')), 3000); T.open(U.bob.cookie).then((s) => { s.on('call:incoming', (e) => { clearTimeout(t); res({ e, s }); }); }); });
  const { e, s: sb } = await incoming;
  assert.deepEqual([e.callId, e.video, e.caller.username], [ack.data.callId, true, 'alice']);

  const ended = wait(sa, 'call:ended');
  assert.equal((await T.api(`/calls/${ack.data.callId}/decline`, U.bob.cookie, { method: 'POST' })).status, 200);
  assert.equal((await ended).reason, 'declined');
  assert.equal((await preview('bob', q)).json.data.show, false, 'a finished call is never shown');
  assert.equal((await T.api(`/calls/${ack.data.callId}/decline`, U.bob.cookie, { method: 'POST' })).status, 404);
  assert.equal((await T.api(`/calls/${ack.data.callId}/decline`, U.carol.cookie, { method: 'POST' })).status, 404, 'strangers cannot decline');
  sb.close(); await settle();
});

test('calls: no push available means "offline"; an unanswered push-rung call sends a missed-call push', { skip }, async () => {
  assert.equal((await emit(sa, 'call:invite', { conversationId: dmAD, video: false })).error.code, 'UNAVAILABLE', 'dave has no subscription');
  sent = [];
  const ack = await emit(sa, 'call:invite', { conversationId: dmAB, video: false });
  assert.ok(ack.ok);
  const ended = wait(sa, 'call:ended', 4000);
  assert.equal((await ended).reason, 'timeout');
  await settle();
  const missed = sent.find((x) => x.body.kind === 'missed_call');
  assert.equal(missed.body.callId, ack.data.callId);
  await settings('bob', { preview: 'full' });
  const pv = (await preview('bob', { kind: 'missed_call', conversationId: dmAB, callId: ack.data.callId })).json.data;
  assert.deepEqual([pv.show, pv.title, pv.body], [true, 'Missed call from Alice', 'Voice call']);
  await settings('bob', { preview: 'generic' });
  sent = [];
  await settings('bob', { calls: false });
  assert.equal((await emit(sa, 'call:invite', { conversationId: dmAB, video: false })).error.code, 'UNAVAILABLE', 'calls switched off');
  await settings('bob', { calls: true });
});

test('HTTP send mirrors socket send, is idempotent and authorised', { skip }, async () => {
  const clientId = uid();
  const r1 = await T.api(`/conversations/${dmAB}/messages`, U.alice.cookie, { method: 'POST', body: { clientId, text: 'sent over HTTP' } });
  assert.equal(r1.status, 201);
  const r2 = await T.api(`/conversations/${dmAB}/messages`, U.alice.cookie, { method: 'POST', body: { clientId, text: 'sent over HTTP' } });
  assert.deepEqual([r2.status, r2.json.data.duplicate, r2.json.data.message.id], [200, true, r1.json.data.message.id]);
  assert.equal((await T.api(`/conversations/${dmAB}/messages`, U.eve.cookie, { method: 'POST', body: { clientId: uid(), text: 'x' } })).status, 404);
  assert.equal((await T.api(`/conversations/${dmAB}/messages`, U.alice.cookie, { method: 'POST', body: { clientId: uid(), text: 'x', senderId: U.bob.id } })).status, 400);
  assert.equal((await T.api(`/conversations/${dmAB}/messages`, U.alice.cookie, { method: 'POST', body: { clientId: uid() } })).status, 400);
});

test('the sweeper removes uploads that were never attached to a message', { skip }, async () => {
  const { Attachment } = await import('../src/models/Attachment.js');
  const { sweepExpired } = await import('../src/services/message.service.js');
  const old = await Attachment.create({ ownerId: U.alice.user._id, purpose: 'message', conversationId: dmAB, kind: 'image', mimeType: 'image/png', name: 'a.png', size: 5, storageKey: `message/x/${uid()}`, status: 'ready', createdAt: new Date(Date.now() - 48 * 3600_000) });
  await Attachment.collection.updateOne({ _id: old._id }, { $set: { createdAt: new Date(Date.now() - 48 * 3600_000) } });
  const fresh = await Attachment.create({ ownerId: U.alice.user._id, purpose: 'message', conversationId: dmAB, kind: 'image', mimeType: 'image/png', name: 'b.png', size: 5, storageKey: `message/x/${uid()}`, status: 'ready' });
  await sweepExpired();
  assert.equal(await Attachment.findById(old._id), null);
  assert.ok(await Attachment.findById(fresh._id), 'recent uploads are kept');
});
