// Call sounds, synthesised with the Web Audio API (no audio files, nothing copied from other apps).
//  - outgoing: a soft, low "ringback" tone while the other person's phone rings (the caller's pre-connect screen)
//  - incoming: a short, gentle four-note melody that loops until you answer or decline
//  - connected / ended: brief cues
// The note data below is plain data so it is easy to retune (and is unit-tested for sane volume and timing).
// Browsers may block audio until the page has had a user interaction; failures are silent by design.
export const PATTERNS = {
  incoming: {
    loopSec: 3.4, gain: 0.14, wave: 'sine', overtone: 0.28,
    notes: [
      { f: 659.25, t: 0.0, d: 0.2 }, { f: 783.99, t: 0.22, d: 0.2 }, { f: 987.77, t: 0.44, d: 0.2 }, { f: 783.99, t: 0.66, d: 0.34 },
      { f: 659.25, t: 1.3, d: 0.2 }, { f: 783.99, t: 1.52, d: 0.2 }, { f: 987.77, t: 1.74, d: 0.5 },
    ],
  },
  outgoing: { loopSec: 4.0, gain: 0.08, wave: 'sine', overtone: 0.12, notes: [{ f: 425, t: 0.0, d: 1.1 }] },
  connected: { loopSec: 0, gain: 0.1, wave: 'sine', overtone: 0.2, notes: [{ f: 880, t: 0, d: 0.09 }, { f: 1318.5, t: 0.1, d: 0.16 }] },
  ended: { loopSec: 0, gain: 0.1, wave: 'sine', overtone: 0, notes: [{ f: 480, t: 0, d: 0.16 }, { f: 480, t: 0.26, d: 0.16 }, { f: 480, t: 0.52, d: 0.16 }] },
};

const ATTACK = 0.025, RELEASE = 0.09;
let ctx = null;
const audioContext = () => {
  const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AC) return null;
  ctx ??= new AC();
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
};

// One note: a sine (plus a quiet octave for warmth) with a soft attack/release so there are no clicks.
function scheduleNote(ac, dest, p, n, at) {
  const out = ac.createGain();
  out.connect(dest);
  const end = at + n.d;
  out.gain.setValueAtTime(0.0001, at);
  out.gain.exponentialRampToValueAtTime(p.gain, at + ATTACK);
  out.gain.setValueAtTime(p.gain, Math.max(at + ATTACK, end - RELEASE));
  out.gain.exponentialRampToValueAtTime(0.0001, end);
  const voices = [[n.f, 1]];
  if (p.overtone) voices.push([n.f * 2, p.overtone]);
  for (const [f, level] of voices) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = p.wave; o.frequency.value = f; g.gain.value = level;
    o.connect(g); g.connect(out);
    o.start(at); o.stop(end + 0.05);
  }
}

function playPattern(ac, dest, p, at) { for (const n of p.notes) scheduleNote(ac, dest, p, n, at + n.t); }

// Loops a pattern until stop() is called. Returns stop().
export function startRingtone(kind) {
  const p = PATTERNS[kind];
  const ac = audioContext();
  if (!p || !ac) return () => {};
  const master = ac.createGain();
  master.gain.value = 1;
  master.connect(ac.destination);
  const tick = () => playPattern(ac, master, p, ac.currentTime + 0.05);
  tick();
  const timer = setInterval(tick, p.loopSec * 1000);
  return () => {
    clearInterval(timer);
    master.gain.cancelScheduledValues(ac.currentTime);
    master.gain.setValueAtTime(master.gain.value, ac.currentTime);
    master.gain.linearRampToValueAtTime(0, ac.currentTime + 0.08);
    setTimeout(() => master.disconnect(), 200);
  };
}

export function playCue(kind) {
  const p = PATTERNS[kind];
  const ac = audioContext();
  if (!p || !ac) return;
  playPattern(ac, ac.destination, p, ac.currentTime + 0.02);
}

// Offline render of a pattern to mono PCM (used by tests and to produce preview files; mirrors scheduleNote).
export function renderPattern(kind, { sampleRate = 22050, loops = 1 } = {}) {
  const p = PATTERNS[kind];
  const total = Math.ceil(((p.loopSec || Math.max(...p.notes.map((n) => n.t + n.d)) + 0.3) * loops) * sampleRate);
  const pcm = new Float32Array(total);
  for (let l = 0; l < loops; l += 1) {
    for (const n of p.notes) {
      const start = (l * (p.loopSec || 0) + n.t) * sampleRate, len = n.d * sampleRate;
      for (let i = 0; i < len; i += 1) {
        const t = i / sampleRate;
        const env = Math.min(1, t / ATTACK) * Math.min(1, (n.d - t) / RELEASE);
        const s = Math.sin(2 * Math.PI * n.f * t) + (p.overtone ? p.overtone * Math.sin(2 * Math.PI * n.f * 2 * t) : 0);
        const idx = Math.floor(start + i);
        if (idx < total) pcm[idx] += p.gain * Math.max(0, env) * s;
      }
    }
  }
  return pcm;
}
