import { useEffect, useRef, useState } from 'react';
import { callManager } from '../../features/calls/callManager.js';
import { useCall } from '../../features/calls/useCall.js';
import { Avatar } from '../common/ui.jsx';
import { formatDuration } from '../../utils/files.js';

// Best-effort ringtone via WebAudio (browsers may block audio until the user has interacted with the page).
function useRingtone(on, pattern) {
  useEffect(() => {
    if (!on) return undefined;
    let ctx, timer;
    try {
      ctx = new AudioContext();
      const beep = () => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = pattern === 'incoming' ? 880 : 440; o.connect(g); g.connect(ctx.destination);
        g.gain.setValueAtTime(0.0001, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.6);
        o.start(); o.stop(ctx.currentTime + 0.65);
        if (pattern === 'incoming') navigator.vibrate?.([300, 200, 300]);
      };
      beep(); timer = setInterval(beep, pattern === 'incoming' ? 2000 : 3000);
    } catch { /* no audio available */ }
    return () => { clearInterval(timer); ctx?.close().catch(() => {}); };
  }, [on, pattern]);
}

function useStream(ref, stream) {
  useEffect(() => { if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream ?? null; }, [ref, stream]);
}

const QUALITY = { good: ['Good connection', 'bg-emerald-500'], fair: ['Fair connection', 'bg-amber-500'], poor: ['Poor connection', 'bg-red-500'] };

function Ctl({ label, onClick, active, danger, children }) {
  return (
    <button onClick={onClick} aria-label={label} aria-pressed={active} title={label}
      className={`grid h-14 w-14 place-items-center rounded-full text-xl text-white ${danger ? 'bg-red-600' : active ? 'bg-white/90 !text-black' : 'bg-white/20'} hover:opacity-90`}>
      {children}
    </button>
  );
}

function IncomingCall({ c }) {
  useRingtone(true, 'incoming');
  return (
    <div role="alertdialog" aria-modal="true" aria-labelledby="inc-title" className="fixed inset-x-0 top-0 z-[60] p-3 md:left-auto md:right-4 md:top-4 md:w-96">
      <div className="flex items-center gap-3 rounded-2xl bg-[#14142b] p-4 text-white shadow-2xl">
        <Avatar name={c.peer?.displayName} mediaId={c.peer?.avatarId} size="h-14 w-14" />
        <div className="min-w-0 flex-1">
          <p id="inc-title" className="truncate font-semibold">{c.peer?.displayName}</p>
          <p className="text-sm text-white/70">Incoming {c.video ? 'video' : 'voice'} call</p>
        </div>
        <button onClick={() => callManager.reject()} aria-label="Decline call" className="grid h-12 w-12 place-items-center rounded-full bg-red-600 text-lg">✕</button>
        <button onClick={() => callManager.accept()} disabled={c.accepting} aria-label="Accept call" autoFocus className="grid h-12 w-12 place-items-center rounded-full bg-emerald-500 text-lg disabled:opacity-60">{c.video ? '🎥' : '📞'}</button>
      </div>
    </div>
  );
}

function CallScreen({ c }) {
  const remote = useRef(null), local = useRef(null);
  const [now, setNow] = useState(Date.now());
  const [pipOk] = useState(() => !!document.pictureInPictureEnabled);
  useStream(remote, c.remoteStream); useStream(local, c.localStream);
  useRingtone(c.phase === 'outgoing', 'outgoing');
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  const status = c.phase === 'ended' ? c.endedText
    : c.phase === 'starting' ? 'Starting…' : c.phase === 'outgoing' ? 'Calling…' : c.phase === 'connecting' ? 'Connecting…'
    : c.reconnecting ? 'Reconnecting…' : formatDuration(now - c.startedAt);
  const showRemoteVideo = c.video && c.remoteStream && !c.remoteVideoOff && c.phase === 'active';
  const touch = matchMedia('(pointer: coarse)').matches;
  const q = QUALITY[c.quality];

  return (
    <div role="dialog" aria-modal="true" aria-label={`${c.video ? 'Video' : 'Voice'} call with ${c.peer?.displayName}`} className="fixed inset-0 z-[60] flex flex-col bg-[#0e0e1f] text-white">
      {/* The remote <video>/<audio> element carries the call audio; keep it mounted for the whole call. */}
      {c.video ? <video ref={remote} autoPlay playsInline className={`absolute inset-0 h-full w-full object-cover ${showRemoteVideo ? '' : 'hidden'}`} /> : <audio ref={remote} autoPlay />}
      {!showRemoteVideo && (
        <div className="relative flex flex-1 flex-col items-center justify-center gap-3">
          <Avatar name={c.peer?.displayName} mediaId={c.peer?.avatarId} size="h-28 w-28 text-4xl" />
          <h2 className="text-2xl font-semibold">{c.peer?.displayName}</h2>
          {c.video && c.remoteVideoOff && c.phase === 'active' && <p className="text-sm text-white/70">Camera is off</p>}
        </div>
      )}
      <div className="absolute inset-x-0 top-0 flex items-center justify-between p-4 pt-[max(1rem,env(safe-area-inset-top))] [text-shadow:0_1px_4px_rgba(0,0,0,.6)]">
        <div><p className="font-semibold">{showRemoteVideo ? c.peer?.displayName : ''}</p><p role="status" aria-live="polite" className="text-sm text-white/80">{status}{c.remoteMuted && c.phase === 'active' ? ' · muted' : ''}</p></div>
        {q && c.phase === 'active' && <span className="flex items-center gap-1.5 rounded-full bg-black/40 px-3 py-1 text-xs"><span className={`h-2 w-2 rounded-full ${q[1]}`} />{q[0]}</span>}
      </div>
      {c.video && c.localStream && <video ref={local} autoPlay playsInline muted className={`absolute right-3 top-20 h-36 w-24 rounded-xl border border-white/20 object-cover md:h-44 md:w-32 ${c.cameraOff ? 'opacity-30' : ''}`} style={{ transform: 'scaleX(-1)' }} />}
      {c.error && <p role="alert" className="relative mx-auto mb-2 max-w-sm rounded-xl bg-red-600/90 px-4 py-2 text-center text-sm">{c.error}</p>}
      {c.phase !== 'ended' && (
        <div className="relative flex flex-wrap items-center justify-center gap-4 p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          <Ctl label={c.muted ? 'Unmute microphone' : 'Mute microphone'} active={c.muted} onClick={() => callManager.toggleMute()}>{c.muted ? '🔇' : '🎙️'}</Ctl>
          {c.video && <Ctl label={c.cameraOff ? 'Turn camera on' : 'Turn camera off'} active={c.cameraOff} onClick={() => callManager.toggleCamera()}>{c.cameraOff ? '🚫' : '📷'}</Ctl>}
          {c.video && touch && <Ctl label="Switch camera" onClick={() => callManager.switchCamera()}>🔄</Ctl>}
          {c.video && pipOk && showRemoteVideo && <Ctl label="Picture in picture" onClick={() => remote.current?.requestPictureInPicture?.().catch(() => {})}>🗗</Ctl>}
          <Ctl label="End call" danger onClick={() => callManager.end()}>📞</Ctl>
        </div>
      )}
    </div>
  );
}

export default function CallOverlay() {
  const c = useCall();
  if (c.phase === 'idle') return null;
  if (c.phase === 'incoming') return <IncomingCall c={c} />;
  return <CallScreen c={c} />;
}
