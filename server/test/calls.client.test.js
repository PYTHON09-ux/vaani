// Drives the REAL client CallManager (the WebRTC state machine) over REAL sockets against the REAL server.
// Only the browser's media engine is faked: it cannot prove audio/video actually flows between browsers.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io as connect } from 'socket.io-client';
import { boot } from './helpers.js';

Object.assign(process.env, { CALL_RING_TIMEOUT_MS: '1200', CALL_DISCONNECT_GRACE_MS: '2000' });
const skip = !process.env.TEST_MONGODB_URI && 'TEST_MONGODB_URI not set';
let T, U, CallManager, qualityFromStats;
const sockets = [], managers = [];

const track = (kind) => ({ kind, enabled: true, stopped: false, stop() { this.stopped = true; } });
const fakeStream = (video) => { const tr = [track('audio'), ...(video ? [track('video')] : [])]; return { tr, getTracks: () => tr, getAudioTracks: () => tr.filter((t) => t.kind === 'audio'), getVideoTracks: () => tr.filter((t) => t.kind === 'video'), removeTrack() {}, addTrack() {} }; };

class FakePc {
  static all = [];
  constructor(cfg) { this.cfg = cfg; this.tracks = []; this.added = []; this.offers = []; FakePc.all.push(this); this.connectionState = 'new'; this.signalingState = 'stable'; }
  addTrack(t) { this.tracks.push(t); }
  getSenders() { return this.tracks.map((t) => ({ track: t, replaceTrack: async () => {} })); }
  async createOffer(opts) { this.offers.push(opts); return { type: 'offer', sdp: `offer-${this.offers.length}` }; }
  async createAnswer() { return { type: 'answer', sdp: 'answer' }; }
  async setLocalDescription(d) { this.localDescription = d; setTimeout(() => this.onicecandidate?.({ candidate: { toJSON: () => ({ candidate: `cand-${d.type}`, sdpMid: '0' }) } }), 0); this.maybeConnect(); }
  async setRemoteDescription(d) { this.remoteDescription = d; setTimeout(() => this.ontrack?.({ streams: [fakeStream(true)], track: track('video') }), 0); this.maybeConnect(); }
  async addIceCandidate(c) { if (!this.remoteDescription) throw new Error('no remote description'); this.added.push(c); }
  maybeConnect() { if (this.localDescription && this.remoteDescription && this.connectionState !== 'connected') { this.connectionState = 'connected'; setTimeout(() => this.onconnectionstatechange?.(), 0); } }
  async getStats() { return new Map(); }
  restartIce() { this.restarted = true; }
  close() { this.signalingState = 'closed'; this.closed = true; }
}

async function makeClient(who, { video = true, deny = null, ice } = {}) {
  const socket = connect(T.host, { extraHeaders: { cookie: U[who].cookie, origin: 'http://localhost:5173' }, transports: ['websocket'], reconnection: false });
  sockets.push(socket);
  await new Promise((res, rej) => { socket.on('connect', res); socket.on('connect_error', rej); });
  const m = new CallManager();
  managers.push(m);
  const streams = [];
  m.attach(socket, U[who].id, {
    PeerConnection: FakePc,
    getUserMedia: async (c) => { if (deny) throw Object.assign(new Error('x'), { name: deny }); const s = fakeStream(!!c.video); streams.push(s); return s; },
    fetchIce: ice ?? (async () => ({ iceServers: [{ urls: ['stun:x'] }], relayAvailable: true })),
    restartAfterMs: 50, giveUpAfterMs: 5000, resetAfterMs: 100,
  });
  return { m, socket, streams };
}
const until = async (fn, ms = 4000, label = 'condition') => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return; await new Promise((r) => setTimeout(r, 20)); } throw new Error(`timed out waiting for ${label}; state=${label}`); };
const phase = (c) => c.m.getState().phase;
const dm = {};

before(async () => {
  if (skip) return;
  T = await boot('callclient'); U = T.users;
  ({ CallManager, qualityFromStats } = await import('../../client/src/features/calls/callManager.js'));
  dm.ab = (await T.api('/conversations', U.alice.cookie, { method: 'POST', body: { userId: U.bob.id } })).json.data.conversation.id;
  dm.ad = (await T.api('/conversations', U.alice.cookie, { method: 'POST', body: { userId: U.dave.id } })).json.data.conversation.id;
});
after(async () => { if (skip) return; managers.forEach((m) => m.detach()); sockets.forEach((s) => s.close()); await T.close(); });

const peerOf = (who) => ({ id: U[who].id, displayName: who, username: who });

test('voice call end to end: ring, accept, negotiate, mute sync, hang up', { skip }, async () => {
  const a = await makeClient('alice', { video: false }), b = await makeClient('bob');
  await a.m.startCall({ conversationId: dm.ab, peer: peerOf('bob'), video: false });
  assert.equal(phase(a), 'outgoing');
  await until(() => phase(b) === 'incoming', 3000, 'bob ringing');
  assert.deepEqual([b.m.getState().peer.username, b.m.getState().video], ['alice', false]);
  assert.equal(a.streams[0].getVideoTracks().length, 0, 'voice calls request no camera');

  await b.m.accept();
  await until(() => phase(a) === 'active' && phase(b) === 'active', 4000, 'both active');
  assert.ok(a.m.getState().startedAt && b.m.getState().remoteStream && a.m.getState().remoteStream);
  assert.equal(a.m.getState().relay, true);
  const pcA = FakePc.all.at(-2), pcB = FakePc.all.at(-1);
  assert.equal(pcA.tracks.length, 1);
  await until(() => pcA.added.length > 0 && pcB.added.length > 0, 2000, 'ICE exchanged'); // candidates were relayed both ways

  a.m.toggleMute();
  await until(() => b.m.getState().remoteMuted, 2000, 'remote mute shown');
  assert.equal(a.streams[0].getAudioTracks()[0].enabled, false);

  await a.m.end();
  await until(() => phase(a) === 'ended' && phase(b) === 'ended', 3000, 'both ended');
  assert.ok(a.streams[0].tr.every((t) => t.stopped), 'microphone released after the call');
  assert.ok(pcA.closed && pcB.closed);
  await until(() => phase(a) === 'idle' && phase(b) === 'idle', 2000, 'back to idle');
});

test('video call: camera toggle reaches the other side', { skip }, async () => {
  const a = await makeClient('alice'), b = await makeClient('bob');
  await a.m.startCall({ conversationId: dm.ab, peer: peerOf('bob'), video: true });
  await until(() => phase(b) === 'incoming', 3000);
  await b.m.accept();
  await until(() => phase(a) === 'active' && phase(b) === 'active', 4000);
  assert.equal(a.streams[0].getVideoTracks().length, 1);
  b.m.toggleCamera();
  await until(() => a.m.getState().remoteVideoOff, 2000, 'camera-off shown to alice');
  assert.equal(b.m.getState().cameraOff, true);
  await b.m.end();
  await until(() => phase(a) === 'ended', 3000);
});

test('permission errors are explained, and nothing is left ringing', { skip }, async () => {
  const a = await makeClient('alice', { deny: 'NotAllowedError' });
  await a.m.startCall({ conversationId: dm.ab, peer: peerOf('bob'), video: true });
  assert.equal(phase(a), 'ended');
  assert.match(a.m.getState().error, /Allow microphone and camera access/);
  assert.equal(a.m.getState().callId, null, 'no call was created on the server');

  const caller = await makeClient('alice'), callee = await makeClient('bob', { deny: 'NotFoundError' });
  await caller.m.startCall({ conversationId: dm.ab, peer: peerOf('bob'), video: false });
  await until(() => phase(callee) === 'incoming', 3000);
  await callee.m.accept();
  assert.match(callee.m.getState().error, /No microphone was found/);
  await until(() => phase(caller) === 'ended', 3000, 'caller told');
  assert.equal(caller.m.getState().endedText, 'Call declined');
});

test('server refusals surface as readable messages (offline callee), decline and no-answer work', { skip }, async () => {
  const a = await makeClient('alice');
  await a.m.startCall({ conversationId: dm.ad, peer: peerOf('dave'), video: false });
  assert.equal(phase(a), 'ended');
  assert.match(a.m.getState().error, /offline/);
  assert.ok(a.streams[0].tr.every((t) => t.stopped), 'mic released when the call could not be placed');

  const a2 = await makeClient('alice'), b2 = await makeClient('bob');
  await a2.m.startCall({ conversationId: dm.ab, peer: peerOf('bob'), video: false });
  await until(() => phase(b2) === 'incoming', 3000);
  await b2.m.reject();
  assert.equal(phase(b2), 'idle');
  await until(() => a2.m.getState().endedText === 'Call declined', 3000);

  const a3 = await makeClient('alice'), b3 = await makeClient('bob');
  await a3.m.startCall({ conversationId: dm.ab, peer: peerOf('bob'), video: false });
  await until(() => phase(b3) === 'incoming', 3000);
  await until(() => a3.m.getState().endedText === 'No answer', 4000, 'ring timeout');
  await until(() => phase(b3) === 'idle', 2000, 'callee stops ringing');
});

test('cancelling before the invite is acknowledged, and answering on another device, both clean up', { skip }, async () => {
  const a = await makeClient('alice'), b1 = await makeClient('bob'), b2 = await makeClient('bob');
  const start = a.m.startCall({ conversationId: dm.ab, peer: peerOf('bob'), video: false });
  a.m.end(); // user taps cancel while the app is still starting the call
  await start;
  assert.equal(phase(a), 'idle');
  await until(() => phase(b1) === 'idle' && phase(b2) === 'idle', 2500, 'any brief ring is cancelled');

  const caller = await makeClient('alice');
  await caller.m.startCall({ conversationId: dm.ab, peer: peerOf('bob'), video: false });
  await until(() => phase(b1) === 'incoming' && phase(b2) === 'incoming', 3000, 'both devices ring');
  await b1.m.accept();
  await until(() => phase(b2) === 'idle', 2000, 'the other device stops ringing');
  await until(() => phase(caller) === 'active', 4000);
  await caller.m.end();
  await until(() => phase(b1) === 'ended', 3000);
});

test('ICE candidates that arrive early are queued; a dropped connection triggers an ICE restart by the caller only', { skip }, async () => {
  const a = await makeClient('alice'), b = await makeClient('bob');
  await a.m.startCall({ conversationId: dm.ab, peer: peerOf('bob'), video: false });
  await until(() => phase(b) === 'incoming', 3000);
  await b.m.accept();
  await until(() => phase(a) === 'active' && phase(b) === 'active', 4000);
  const pcB = FakePc.all.at(-2), pcA = FakePc.all.at(-1); // callee's pc exists first; the caller's is created on 'call:accepted'

  // an early candidate (before any remote description) must be queued, not dropped or thrown
  const early = new FakePc({}); early.remoteDescription = null;
  a.m.pendingIce = []; const savedRd = pcA.remoteDescription; pcA.remoteDescription = null;
  await a.m.onSignal({ callId: a.m.getState().callId, kind: 'ice', data: { candidate: 'early' } });
  assert.deepEqual(a.m.pendingIce.map((c) => c.candidate), ['early']);
  pcA.remoteDescription = savedRd; await a.m.flushIce();
  assert.ok(pcA.added.some((c) => c.candidate === 'early'));

  pcA.connectionState = 'disconnected'; pcA.onconnectionstatechange();
  assert.equal(a.m.getState().reconnecting, true);
  await until(() => pcA.restarted && pcA.offers.some((o) => o?.iceRestart), 2000, 'caller restarts ICE');
  assert.equal(pcB.restarted, undefined, 'the callee never initiates a restart');
  await until(() => pcB.localDescription.sdp === 'answer' && pcB.remoteDescription.sdp.startsWith('offer-2'), 2000, 'callee answers the restart offer');
  pcA.connectionState = 'connected'; pcA.onconnectionstatechange();
  assert.equal(a.m.getState().reconnecting, false);
  assert.equal(phase(a), 'active');
  await a.m.end();
  await until(() => phase(b) === 'ended', 3000);
});

test('call quality is derived from RTT and packet loss between samples', { skip }, async () => {
  const report = (rtt, lost, recv) => new Map([['p', { type: 'candidate-pair', nominated: true, currentRoundTripTime: rtt }], ['i', { type: 'inbound-rtp', packetsLost: lost, packetsReceived: recv }]]);
  assert.equal(qualityFromStats(report(0.05, 0, 100)).quality, 'good');
  assert.equal(qualityFromStats(report(0.25, 0, 100)).quality, 'fair');
  assert.equal(qualityFromStats(report(0.6, 0, 100)).quality, 'poor');
  const first = qualityFromStats(report(0.05, 0, 100));
  assert.equal(qualityFromStats(report(0.05, 12, 188), first.sample).quality, 'poor', '12% loss since the last sample');
});

test('minimising only changes the layout: the call continues and chat messages keep working during it', { skip }, async () => {
  const a = await makeClient('alice'), b = await makeClient('bob');
  a.m.setMinimized(true);
  assert.equal(a.m.getState().minimized, false, 'nothing to minimise while idle');
  await a.m.startCall({ conversationId: dm.ab, peer: peerOf('bob'), video: false });
  await until(() => phase(b) === 'incoming', 3000);
  b.m.setMinimized(true);
  assert.equal(b.m.getState().minimized, false, 'an incoming call cannot be minimised');
  await b.m.accept();
  await until(() => phase(a) === 'active' && phase(b) === 'active', 4000);

  a.m.setMinimized(true);
  assert.equal(a.m.getState().minimized, true);
  const pc = FakePc.all.at(-1);
  assert.equal(pc.closed, undefined, 'the peer connection is untouched by minimising');
  // chat while on the call: send a message on the same socket the call uses
  const got = new Promise((res) => b.socket.once('message:new', res));
  const ack = await new Promise((res) => a.socket.timeout(3000).emit('message:send', { conversationId: dm.ab, clientId: `during-call-${Date.now()}`, text: 'sending while on a call' }, (e, r) => res(r)));
  assert.ok(ack.ok);
  assert.equal((await got).message.text, 'sending while on a call');
  assert.equal(phase(a), 'active', 'the call is still up');
  a.m.setMinimized(false);
  assert.equal(a.m.getState().minimized, false);
  await a.m.end();
  await until(() => phase(a) === 'ended' && phase(b) === 'ended', 3000);
  a.m.setMinimized(true); // allowed while the end notice shows, then everything resets
  await until(() => phase(a) === 'idle', 2000);
  assert.equal(a.m.getState().minimized, false, 'state resets for the next call');
});
