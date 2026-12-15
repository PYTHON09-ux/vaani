import { api } from '../../services/api.js';

// WebRTC call state machine for 1:1 voice/video calls. Plain class (not Redux): it owns non-serialisable
// objects (RTCPeerConnection, MediaStreams). React subscribes through useSyncExternalStore (see useCall.js).
// Signaling goes over Socket.IO; media flows peer-to-peer (or through TURN when direct paths fail).
const FALLBACK_ICE = [{ urls: ['stun:stun.l.google.com:19302'] }];
const END_TEXT = { timeout: 'No answer', declined: 'Call declined', hangup: 'Call ended', connection_lost: 'Connection lost', connection_failed: 'Could not connect', busy: 'Busy' };

const idle = () => ({
  phase: 'idle', // idle | starting | outgoing | incoming | connecting | active | ended
  callId: null, conversationId: null, peer: null, video: false, direction: null,
  muted: false, cameraOff: false, remoteMuted: false, remoteVideoOff: false, reconnecting: false, accepting: false,
  quality: null, startedAt: null, error: null, endedText: null, durationSec: 0, localStream: null, remoteStream: null, relay: false,
  minimized: false, viaPush: false, outputId: null,
});

export function friendlyMediaError(e, video) {
  const what = video ? 'microphone and camera' : 'microphone';
  if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') return `Allow ${what} access in your browser settings to make calls.`;
  if (e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError') return `No ${what} was found on this device.`;
  if (e?.name === 'NotReadableError') return `Your ${what} is being used by another app.`;
  return 'Could not start the call.';
}

// Turns two successive getStats() reports into good/fair/poor using RTT and packet loss.
export function qualityFromStats(report, prev) {
  let rtt = null, lost = 0, received = 0;
  report.forEach((s) => {
    if (s.type === 'candidate-pair' && (s.nominated || s.state === 'succeeded') && s.currentRoundTripTime != null) rtt = s.currentRoundTripTime * 1000;
    if (s.type === 'inbound-rtp' && !s.isRemote) { lost += s.packetsLost ?? 0; received += s.packetsReceived ?? 0; }
  });
  const dLost = Math.max(0, lost - (prev?.lost ?? 0)), dRecv = Math.max(0, received - (prev?.received ?? 0));
  const lossPct = dLost + dRecv > 0 ? (dLost / (dLost + dRecv)) * 100 : 0;
  let quality = 'good';
  if ((rtt != null && rtt > 400) || lossPct > 8) quality = 'poor';
  else if ((rtt != null && rtt > 150) || lossPct > 2) quality = 'fair';
  return { quality, sample: { lost, received } };
}

export class CallManager {
  constructor() {
    this.state = idle();
    this.listeners = new Set();
    this.subscribe = (fn) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
    this.getState = () => this.state;
    this.socket = null; this.pc = null; this.queue = Promise.resolve(); this.pendingIce = []; this.timers = {}; this.cancelled = false; this.facing = 'user'; this.handlers = [];
  }

  set(patch) { this.state = { ...this.state, ...patch }; this.listeners.forEach((l) => l()); }

  attach(socket, meId, deps = {}) {
    this.detach();
    this.socket = socket; this.meId = meId;
    this.deps = {
      PeerConnection: deps.PeerConnection ?? globalThis.RTCPeerConnection,
      getUserMedia: deps.getUserMedia ?? ((c) => navigator.mediaDevices.getUserMedia(c)),
      fetchIce: deps.fetchIce ?? (() => api('/calls/ice-servers')),
      restartAfterMs: deps.restartAfterMs ?? 4000, giveUpAfterMs: deps.giveUpAfterMs ?? 20000, resetAfterMs: deps.resetAfterMs ?? 2500,
    };
    const on = (evt, fn) => { socket.on(evt, fn); this.handlers.push([evt, fn]); };
    on('call:incoming', (p) => this.onIncoming(p));
    on('call:accepted', (p) => this.onAccepted(p));
    on('call:signal', (p) => { this.queue = this.queue.then(() => this.onSignal(p)).catch(() => {}); });
    on('call:media', (p) => { if (p.callId === this.state.callId) this.set({ remoteMuted: !p.audio, remoteVideoOff: this.state.video && !p.video }); });
    on('call:ended', (p) => this.onEnded(p));
    on('call:handled', (p) => { if (this.state.phase === 'incoming' && p.callId === this.state.callId) this.reset(); }); // answered on another device
    on('disconnect', () => { if (['outgoing', 'incoming'].includes(this.state.phase)) this.finishLocal('Connection lost'); });
  }

  detach() {
    this.handlers.forEach(([e, f]) => this.socket?.off(e, f));
    this.handlers = [];
    this.cleanup();
    clearTimeout(this.timers.reset);
    this.state = idle();
    this.listeners.forEach((l) => l());
  }

  ack(event, payload) {
    return new Promise((resolve) => {
      if (!this.socket?.connected) return resolve({ ok: false, error: { code: 'OFFLINE', message: "You're offline. Reconnecting…" } });
      this.socket.timeout(8000).emit(event, payload, (err, res) => resolve(err ? { ok: false, error: { code: 'TIMEOUT', message: 'No response from the server.' } } : res));
      return undefined;
    });
  }
  signal(kind, data) { return this.ack('call:signal', { callId: this.state.callId, kind, data }); }

  media(video) {
    return this.deps.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: video ? { facingMode: this.facing, width: { ideal: 1280 }, height: { ideal: 720 } } : false,
    });
  }

  // ---- outgoing ----
  async startCall({ conversationId, peer, video }) {
    if (this.state.phase !== 'idle') return;
    clearTimeout(this.timers.reset);
    this.cancelled = false;
    this.set({ ...idle(), phase: 'starting', conversationId, peer, video, direction: 'outgoing' });
    let stream;
    try { stream = await this.media(video); } catch (e) { return this.fail(friendlyMediaError(e, video)); }
    if (this.cancelled) { stream.getTracks().forEach((t) => t.stop()); return this.reset(); }
    this.set({ localStream: stream });
    const r = await this.ack('call:invite', { conversationId, video });
    if (!r.ok) return this.fail(r.error.message);
    if (this.cancelled) { await this.ack('call:end', { callId: r.data.callId }); return this.reset(); }
    this.set({ callId: r.data.callId, phase: 'outgoing', viaPush: !!r.data.viaPush });
    return undefined;
  }

  async onAccepted({ callId }) {
    if (callId !== this.state.callId || this.state.phase !== 'outgoing') return;
    this.set({ phase: 'connecting' });
    try {
      await this.createPc(this.state.localStream);
      const offer = await this.pc.createOffer();
      await this.pc.setLocalDescription(offer);
      await this.signal('offer', { type: offer.type, sdp: offer.sdp });
    } catch { this.hangup('connection_failed'); }
  }

  // ---- incoming ----
  onIncoming(p) {
    if (this.state.phase !== 'idle') return; // the server never rings a busy user; this guards stale events
    clearTimeout(this.timers.reset);
    this.set({ ...idle(), phase: 'incoming', callId: p.callId, conversationId: p.conversationId, peer: p.caller, video: p.video, direction: 'incoming' });
  }

  async accept() {
    const { phase, callId, video, accepting } = this.state;
    if (phase !== 'incoming' || accepting) return;
    this.set({ accepting: true });
    let stream;
    try { stream = await this.media(video); } catch (e) {
      await this.ack('call:reject', { callId });
      return this.fail(friendlyMediaError(e, video));
    }
    try {
      await this.createPc(stream); // ready for the offer before the caller can send it
      const r = await this.ack('call:accept', { callId });
      if (!r.ok) throw new Error(r.error.message);
      this.set({ phase: 'connecting', localStream: stream, accepting: false });
    } catch (e) { stream.getTracks().forEach((t) => t.stop()); return this.fail(e.message || 'Could not answer the call.'); }
    return undefined;
  }

  async reject() {
    if (this.state.phase !== 'incoming') return;
    await this.ack('call:reject', { callId: this.state.callId });
    this.reset();
  }

  // ---- peer connection ----
  async createPc(stream) {
    let servers = FALLBACK_ICE, relay = false;
    try { const d = await this.deps.fetchIce(); servers = d.iceServers; relay = d.relayAvailable; } catch { /* fall back to public STUN */ }
    this.set({ relay });
    const pc = new this.deps.PeerConnection({ iceServers: servers });
    this.pc = pc; this.pendingIce = []; this.remote = null;
    stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    pc.onicecandidate = (e) => { if (e.candidate) this.signal('ice', e.candidate.toJSON ? e.candidate.toJSON() : e.candidate); };
    pc.ontrack = (e) => {
      if (e.streams?.[0]) this.set({ remoteStream: e.streams[0] });
      else { this.remote ??= new MediaStream(); this.remote.addTrack(e.track); this.set({ remoteStream: this.remote }); }
    };
    pc.onconnectionstatechange = () => this.onConnectionState(pc.connectionState);
    if (stream && this.state.video && !stream.getVideoTracks().length) this.set({ cameraOff: true });
  }

  onConnectionState(s) {
    if (s === 'connected') {
      clearTimeout(this.timers.restart); clearTimeout(this.timers.giveUp);
      this.set({ phase: 'active', reconnecting: false, startedAt: this.state.startedAt ?? Date.now() });
      this.startStats();
    } else if (s === 'disconnected' || s === 'failed') {
      if (this.state.phase !== 'active' && this.state.phase !== 'connecting') return;
      this.set({ reconnecting: this.state.phase === 'active' });
      clearTimeout(this.timers.restart);
      this.timers.restart = setTimeout(() => this.restartIce(), s === 'failed' ? 0 : this.deps.restartAfterMs);
      if (!this.timers.giveUp) this.timers.giveUp = setTimeout(() => this.hangup('connection_failed'), this.deps.giveUpAfterMs);
    }
  }

  // The caller drives ICE restarts so both sides never renegotiate at once.
  async restartIce() {
    if (this.state.direction !== 'outgoing' || !this.pc || this.pc.signalingState === 'closed') return;
    try {
      this.pc.restartIce?.();
      const offer = await this.pc.createOffer({ iceRestart: true });
      await this.pc.setLocalDescription(offer);
      await this.signal('offer', { type: offer.type, sdp: offer.sdp });
    } catch { /* the give-up timer will end the call */ }
  }

  async onSignal({ callId, kind, data }) {
    if (callId !== this.state.callId || !this.pc) return;
    if (kind === 'offer') {
      await this.pc.setRemoteDescription(data);
      await this.flushIce();
      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);
      await this.signal('answer', { type: answer.type, sdp: answer.sdp });
    } else if (kind === 'answer') {
      await this.pc.setRemoteDescription(data);
      await this.flushIce();
    } else if (kind === 'ice') {
      if (this.pc.remoteDescription) await this.pc.addIceCandidate(data).catch(() => {});
      else this.pendingIce.push(data); // candidates can outrun the offer/answer
    }
  }
  async flushIce() { const q = this.pendingIce; this.pendingIce = []; for (const c of q) await this.pc.addIceCandidate(c).catch(() => {}); }

  startStats() {
    clearInterval(this.timers.stats);
    let prev = null;
    this.timers.stats = setInterval(async () => {
      try { const { quality, sample } = qualityFromStats(await this.pc.getStats(), prev); prev = sample; if (quality !== this.state.quality) this.set({ quality }); } catch { /* ignore */ }
    }, 3000);
  }

  // ---- controls ----
  // Minimising only changes the layout: the call, its audio and its peer connection are untouched, so you can keep
  // using the app (chats, calls list, settings) while the call continues.
  setMinimized(minimized) { if (!['idle', 'incoming'].includes(this.state.phase)) this.set({ minimized: !!minimized }); }
  setOutput(outputId) { this.set({ outputId }); }
  toggleMute() {
    const track = this.state.localStream?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    this.set({ muted: !track.enabled });
    this.ack('call:media', { callId: this.state.callId, audio: track.enabled, video: !this.state.cameraOff });
  }
  toggleCamera() {
    const track = this.state.localStream?.getVideoTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    this.set({ cameraOff: !track.enabled });
    this.ack('call:media', { callId: this.state.callId, audio: !this.state.muted, video: track.enabled });
  }
  async switchCamera() {
    const old = this.state.localStream?.getVideoTracks()[0];
    if (!old || !this.pc) return;
    this.facing = this.facing === 'user' ? 'environment' : 'user';
    try {
      const fresh = (await this.deps.getUserMedia({ video: { facingMode: this.facing } })).getVideoTracks()[0];
      const sender = this.pc.getSenders().find((s) => s.track?.kind === 'video');
      await sender?.replaceTrack(fresh);
      old.stop();
      this.state.localStream.removeTrack(old); this.state.localStream.addTrack(fresh);
      this.set({ localStream: this.state.localStream, cameraOff: false });
    } catch { this.facing = this.facing === 'user' ? 'environment' : 'user'; }
  }

  // ---- ending ----
  async hangup(reason = 'hangup') {
    const { phase, callId } = this.state;
    if (phase === 'idle' || phase === 'ended') return;
    if (phase === 'starting') { this.cancelled = true; this.reset(); return; }
    if (callId) await this.ack('call:end', { callId });
    this.finishLocal(END_TEXT[reason] ?? 'Call ended');
  }
  end() { return this.hangup(); }

  onEnded({ callId, reason, durationSec }) {
    if (callId !== this.state.callId || ['idle', 'ended'].includes(this.state.phase)) return;
    if (this.state.direction === 'incoming' && this.state.phase === 'incoming') return this.reset(); // caller gave up while ringing
    return this.finishLocal(END_TEXT[reason] ?? 'Call ended', durationSec);
  }

  finishLocal(text, durationSec) {
    const secs = durationSec ?? (this.state.startedAt ? Math.round((Date.now() - this.state.startedAt) / 1000) : 0);
    this.cleanup();
    this.set({ phase: 'ended', endedText: text, durationSec: secs, localStream: null, remoteStream: null, reconnecting: false });
    clearTimeout(this.timers.reset);
    this.timers.reset = setTimeout(() => this.reset(), this.deps?.resetAfterMs ?? 2500);
  }
  fail(message) {
    this.cleanup();
    this.set({ ...idle(), phase: 'ended', error: message, endedText: message, peer: this.state.peer });
    clearTimeout(this.timers.reset);
    this.timers.reset = setTimeout(() => this.reset(), 4000);
  }
  reset() { this.cleanup(); clearTimeout(this.timers.reset); this.set(idle()); }

  cleanup() {
    clearInterval(this.timers.stats); clearTimeout(this.timers.restart); clearTimeout(this.timers.giveUp); this.timers.giveUp = null;
    this.state.localStream?.getTracks().forEach((t) => t.stop());
    if (this.pc) { this.pc.onicecandidate = this.pc.ontrack = this.pc.onconnectionstatechange = null; try { this.pc.close(); } catch { /* already closed */ } }
    this.pc = null; this.pendingIce = []; this.remote = null;
  }
}

export const callManager = new CallManager();
