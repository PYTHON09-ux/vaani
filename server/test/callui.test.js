// Call UI checks that need no browser: window snapping, sound design, and a server-side render of every call screen
// in every state (catches crashes and missing labels). It cannot judge how the screens LOOK; review them on a device.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';

const CLIENT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client');
let vite, M, UI, BarComp, mgr, files, floatPos, sounds;

before(async () => {
  const { createServer } = await import('vite');
  const react = (await import('@vitejs/plugin-react')).default;
  vite = await createServer({ root: CLIENT, configFile: false, plugins: [react()], logLevel: 'silent', appType: 'custom', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } });
  M = await vite.ssrLoadModule('/src/features/calls/callManager.js');
  mgr = M.callManager;
  UI = await vite.ssrLoadModule('/src/components/calls/CallOverlay.jsx');
  BarComp = (await vite.ssrLoadModule('/src/components/calls/CallBar.jsx')).default;
  files = await vite.ssrLoadModule('/src/utils/files.js');
  floatPos = await vite.ssrLoadModule('/src/features/calls/floatPosition.js');
  sounds = await vite.ssrLoadModule('/src/features/calls/sounds.js');
});
after(async () => { await vite?.close(); });

const peer = { id: 'p1', displayName: 'Asha Rao', username: 'asha', avatarId: null };
const base = { phase: 'idle', callId: 'c1', conversationId: 'conv1', peer, video: false, direction: 'outgoing', muted: false, cameraOff: false, remoteMuted: false, remoteVideoOff: false, reconnecting: false, accepting: false, quality: null, startedAt: null, error: null, endedText: null, durationSec: 0, localStream: null, remoteStream: null, relay: false, minimized: false, viaPush: false, outputId: null };
const render = (patch, el = 'Overlay') => {
  mgr.state = { ...base, ...patch };
  const node = el === 'Bar' ? React.createElement(BarComp) : React.createElement(UI.default);
  return renderToString(React.createElement(MemoryRouter, null, node));
};
const stream = (video) => ({ getTracks: () => [], getAudioTracks: () => [{}], getVideoTracks: () => (video ? [{}] : []) });

test('an idle manager renders nothing; the call audio element exists for every live call', () => {
  assert.equal(render({ phase: 'idle' }), '');
  for (const phase of ['outgoing', 'connecting', 'active']) assert.match(render({ phase, startedAt: Date.now() }), /<audio/);
  assert.match(render({ phase: 'active', minimized: true, startedAt: Date.now() }), /<audio/, 'still mounted when minimised, so minimising never cuts the sound');
});

test('incoming call: full-screen on phones, compact card on desktop, both with Accept and Decline', () => {
  const html = render({ phase: 'incoming', direction: 'incoming' });
  assert.match(html, /aria-label="Incoming voice call from Asha Rao"/);
  assert.match(html, /aria-label="Accept"/); assert.match(html, /aria-label="Decline"/);
  assert.match(html, /md:hidden/); assert.match(html, /hidden[^"]*md:block/);
  assert.match(render({ phase: 'incoming', direction: 'incoming', video: true }), /Incoming video call/);
  assert.doesNotMatch(render({ phase: 'incoming', direction: 'incoming', minimized: true }), /Expand call/, 'an incoming call is never minimised');
});

test('outgoing and connecting screens show clear status, rings, and the right controls', () => {
  const out = render({ phase: 'outgoing' });
  assert.match(out, /Calling…/); assert.match(out, /call-ring/); assert.match(out, /aria-label="End"/); assert.match(out, /aria-label="Message"/); assert.match(out, /aria-label="Mute"/);
  assert.doesNotMatch(out, /aria-label="Camera"/, 'voice calls have no camera control');
  assert.match(render({ phase: 'outgoing', viaPush: true }), /Waiting for Asha Rao to open Vaani/);
  assert.match(render({ phase: 'connecting' }), /Connecting…/);
  assert.match(render({ phase: 'outgoing', video: true, localStream: stream(true) }), /aria-label="Camera"/);
  assert.match(render({ phase: 'starting' }), /Starting…/);
});

test('active calls: timer, mute state, minimise control, quality, reconnecting, video layout', () => {
  const v = render({ phase: 'active', startedAt: Date.now() - 65_000, quality: 'good' });
  assert.match(v, /1:0[56]/); assert.match(v, /Minimise call and keep using the app/); assert.match(v, /aria-label="Good connection"/); assert.doesNotMatch(v, /call-ring/);
  assert.match(render({ phase: 'active', startedAt: Date.now() - 3_700_000 }), /1:01:4\d/, 'hours are shown for long calls');
  const muted = render({ phase: 'active', startedAt: Date.now(), muted: true });
  assert.match(muted, /aria-label="Unmute" aria-pressed="true"/);
  assert.doesNotMatch(v, /aria-label="Message" aria-pressed/, 'only real toggles announce a pressed state');
  assert.match(v, /aria-label="Mute" aria-pressed="false"/);
  assert.match(render({ phase: 'active', startedAt: Date.now(), remoteMuted: true }), /Muted/);
  assert.match(render({ phase: 'active', startedAt: Date.now(), reconnecting: true }), /Reconnecting…/);
  const vid = render({ phase: 'active', video: true, startedAt: Date.now(), localStream: stream(true), remoteStream: stream(true) });
  assert.match(vid, /<video/); assert.match(vid, /Swap your video and theirs/); assert.match(vid, /aria-label="Camera"/);
  assert.match(render({ phase: 'active', video: true, startedAt: Date.now(), localStream: stream(true), remoteStream: stream(true), remoteVideoOff: true }), /Their camera is off/);
});

test('ended and failed calls explain what happened and offer no controls', () => {
  const ended = render({ phase: 'ended', endedText: 'Call declined' });
  assert.match(ended, /Call declined/); assert.doesNotMatch(ended, /aria-label="End"/); assert.doesNotMatch(ended, /aria-label="Mute"/);
  assert.match(render({ phase: 'ended', endedText: 'x', error: 'Allow microphone access in your browser settings to make calls.' }), /role="alert"[^>]*>Allow microphone access/);
});

test('minimised: floating window on desktop, "return to call" bar on phones, both keep call controls', () => {
  const voice = render({ phase: 'active', minimized: true, startedAt: Date.now() - 5000 });
  assert.match(voice, /aria-label="Voice call in progress with Asha Rao"/); assert.match(voice, /aria-label="Expand call"/); assert.match(voice, /aria-label="End call"/); assert.match(voice, /aria-label="Mute"/);
  assert.doesNotMatch(voice, /Minimise call and keep using the app/, 'not the full-screen layout');
  const video = render({ phase: 'active', minimized: true, video: true, startedAt: Date.now(), remoteStream: stream(true) });
  assert.match(video, /<video/); assert.match(video, /aria-label="Video call in progress with Asha Rao"/);
  const bar = render({ phase: 'active', minimized: true, startedAt: Date.now() }, 'Bar');
  assert.match(bar, /Tap to return to call · Asha Rao/); assert.match(bar, /aria-label="End call"/); assert.match(bar, /md:hidden/);
  assert.equal(render({ phase: 'active', minimized: false }, 'Bar'), '', 'no bar while the call is full screen');
  assert.equal(render({ phase: 'incoming', minimized: true }, 'Bar'), '');
  assert.match(render({ phase: 'ended', minimized: true, endedText: 'Call ended' }, 'Bar'), /Call ended/, 'a minimised call ends with a brief notice, not a full-screen takeover');
  assert.match(render({ phase: 'outgoing', minimized: true }), /Calling…/);
});

test('call screens use vector icons only (no emoji glyphs)', () => {
  const all = ['incoming', 'outgoing', 'active'].map((phase) => render({ phase, video: true, startedAt: Date.now(), localStream: stream(true), remoteStream: stream(true), direction: phase === 'incoming' ? 'incoming' : 'outgoing' })).join('') + render({ phase: 'active', minimized: true, startedAt: Date.now() }) + render({ phase: 'active', minimized: true, startedAt: Date.now() }, 'Bar');
  assert.doesNotMatch(all, /\p{Extended_Pictographic}/u);
  assert.match(all, /<svg/);
});

test('minimised window: snaps to the nearest side, stays on screen, restores sane positions', () => {
  const { snapFloat, floatStyle } = floatPos;
  const vw = 1200, vh = 800, w = 296, h = 76;
  assert.deepEqual(snapFloat({ x: 100, y: 300, w, h, vw, vh }), { side: 'left', y: 300 });
  assert.deepEqual(snapFloat({ x: 900, y: 300, w, h, vw, vh }), { side: 'right', y: 300 });
  assert.equal(snapFloat({ x: 500, y: -50, w, h, vw, vh }).y, 12, 'cannot be dragged above the screen');
  assert.equal(snapFloat({ x: 500, y: 5000, w, h, vw, vh }).y, vh - h - 12, 'cannot be dragged below the screen');
  assert.equal(snapFloat({ x: 903, y: 10, w, h, vw, vh }).side, 'right', 'centre line decides the side');
  assert.deepEqual(floatStyle({ side: 'right', y: 84 }, { w, h }, vw, vh), { right: 12, top: 84 });
  assert.deepEqual(floatStyle({ side: 'left', y: 9999 }, { w, h }, vw, 600), { left: 12, top: 600 - h - 12 }, 're-clamped after the window shrinks');
});

test('timer formatting handles hours', () => {
  const f = files.formatDuration;
  assert.deepEqual([f(0), f(65_000), f(3_599_000), f(3_600_000), f(3_725_000), f(undefined)], ['0:00', '1:05', '59:59', '1:00:00', '1:02:05', '0:00']);
});

test('sound design: audible range, gentle levels, no overlapping melody notes, loops fit their period', () => {
  const { PATTERNS, renderPattern } = sounds;
  for (const [name, p] of Object.entries(PATTERNS)) {
    assert.ok(p.gain <= 0.16, `${name} is quiet enough (gain ${p.gain})`);
    for (const n of p.notes) { assert.ok(n.f >= 300 && n.f <= 1500, `${name} note ${n.f}Hz is comfortable`); assert.ok(n.d > 0.05); if (p.loopSec) assert.ok(n.t + n.d <= p.loopSec, `${name} fits its loop`); }
    const sorted = [...p.notes].sort((a, b) => a.t - b.t);
    sorted.slice(1).forEach((n, i) => assert.ok(n.t >= sorted[i].t + sorted[i].d - 0.03, `${name} notes do not pile up`));
    const pcm = renderPattern(name);
    const peak = pcm.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    assert.ok(peak > 0.02, `${name} is audible (peak ${peak.toFixed(3)})`);
    assert.ok(peak <= 0.2, `${name} never gets loud (peak ${peak.toFixed(3)})`);
    assert.ok(pcm.every(Number.isFinite));
    assert.ok(Math.abs(pcm[0]) < 0.01, `${name} starts from silence (no click)`);
  }
  assert.ok(PATTERNS.outgoing.gain < PATTERNS.incoming.gain, 'the caller\'s ringback is softer than the ringtone');
  assert.equal(PATTERNS.incoming.notes.length, 7);
});

test('ringtone loops while a call rings, stops cleanly, and cues play once', async (t) => {
  const made = { osc: 0, gains: 0, disconnected: 0 };
  const param = () => ({ value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} });
  globalThis.AudioContext = class { constructor() { this.currentTime = 0; this.state = 'running'; this.destination = {}; }
    createGain() { made.gains += 1; return { gain: param(), connect() {}, disconnect() { made.disconnected += 1; } }; }
    createOscillator() { made.osc += 1; return { frequency: { value: 0 }, connect() {}, start() {}, stop() {} }; } };
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const stop = sounds.startRingtone('incoming');
  assert.equal(made.osc, 14, 'first pass: 7 notes with an overtone each');
  t.mock.timers.tick(3400);
  assert.equal(made.osc, 28, 'repeats every loop while ringing');
  stop();
  t.mock.timers.tick(10_000);
  assert.equal(made.osc, 28, 'nothing more is scheduled after stop');
  assert.ok(made.disconnected >= 1, 'the master output is released');
  const before = made.osc;
  sounds.playCue('ended');
  assert.equal(made.osc - before, 3, 'three short tones');
  sounds.playCue('does-not-exist');
  delete globalThis.AudioContext;
  assert.doesNotThrow(() => sounds.startRingtone('incoming')(), 'silently does nothing where Web Audio is unavailable');
});
