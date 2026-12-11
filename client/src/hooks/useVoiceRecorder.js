import { useCallback, useEffect, useRef, useState } from 'react';

export const MAX_VOICE_MS = 15 * 60_000; // the composer sends automatically at this limit
const BARS = 40;
const pickMime = () => ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((m) => globalThis.MediaRecorder?.isTypeSupported?.(m)) || '';

// Records a voice note and samples loudness for a waveform that is stored with the message.
export function useVoiceRecorder() {
  const [state, setState] = useState('idle'); // idle | recording
  const [elapsed, setElapsed] = useState(0);
  const [live, setLive] = useState([]);
  const [error, setError] = useState('');
  const r = useRef({});

  const cleanup = useCallback(() => {
    const x = r.current;
    clearInterval(x.timer);
    x.stream?.getTracks().forEach((t) => t.stop());
    x.ctx?.close().catch(() => {});
    r.current = {};
    setState('idle'); setElapsed(0); setLive([]);
  }, []);
  useEffect(() => cleanup, [cleanup]);

  const start = useCallback(async () => {
    setError('');
    if (!navigator.mediaDevices?.getUserMedia || !globalThis.MediaRecorder) { setError('Voice messages are not supported in this browser.'); return false; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = pickMime();
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      const chunks = []; const samples = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      const startedAt = Date.now();
      const timer = setInterval(() => {
        analyser.getByteTimeDomainData(buf);
        let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
        samples.push(peak); setLive(samples.slice(-32).map((p) => Math.min(100, p * 1.6)));
        const ms = Date.now() - startedAt; setElapsed(ms);
      }, 100);
      r.current = { rec, stream, ctx, chunks, samples, startedAt, timer, mimeType: rec.mimeType || mimeType || 'audio/webm' };
      rec.start(250);
      setState('recording');
      return true;
    } catch {
      setError('Microphone access was blocked. Allow it in your browser settings to send voice messages.');
      cleanup();
      return false;
    }
  }, [cleanup]);

  // Resolves with a File + duration + 40-bar waveform (0-100).
  const stop = useCallback(() => new Promise((resolve) => {
    const x = r.current;
    if (!x.rec) return resolve(null);
    x.rec.onstop = () => {
      const durationMs = Date.now() - x.startedAt;
      const max = Math.max(1, ...x.samples);
      const waveform = Array.from({ length: BARS }, (_, i) => {
        const a = Math.floor((i * x.samples.length) / BARS); const b = Math.max(a + 1, Math.floor(((i + 1) * x.samples.length) / BARS));
        const slice = x.samples.slice(a, b); return Math.round((Math.max(0, ...slice) / max) * 100);
      });
      const mime = x.mimeType.split(';')[0];
      const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
      const file = new File(x.chunks, `voice-${Date.now()}.${ext}`, { type: mime });
      cleanup();
      resolve({ file, durationMs, waveform });
    };
    x.rec.stop();
  }), [cleanup]);

  return { state, elapsed, live, error, start, stop, cancel: cleanup };
}
