import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { callManager } from '../../features/calls/callManager.js';
import { FLOAT_MARGIN, floatStyle, loadFloatPos, saveFloatPos, snapFloat } from '../../features/calls/floatPosition.js';
import { Avatar } from '../common/ui.jsx';
import Icon from '../common/Icon.jsx';
import { CallBackdrop, PeerHero, QualityPill, RoundButton, isRinging, statusText, useStream, useTicker } from './CallParts.jsx';

const isTouch = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
const canPip = () => typeof document !== 'undefined' && !!document.pictureInPictureEnabled;
const canPickOutput = () => typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
const kindText = (c) => `${c.video ? 'Video' : 'Voice'} call`;

// ---------------- Incoming ----------------
export function IncomingCall({ c }) {
  const name = c.peer?.displayName ?? 'Someone';
  return (
    <>
      {/* Phones: full screen, like a native incoming call */}
      <div role="alertdialog" aria-modal="true" aria-label={`Incoming ${kindText(c).toLowerCase()} from ${name}`} className="fixed inset-0 z-[60] flex flex-col items-center overflow-hidden bg-[#07070f] text-white md:hidden">
        <CallBackdrop peer={c.peer} />
        <div className="relative mt-24 flex flex-1 flex-col items-center gap-5 px-6 text-center">
          <PeerHero peer={c.peer} ringing />
          <div className="mt-6">
            <h2 className="text-3xl font-semibold">{name}</h2>
            <p className="mt-1 text-white/70">Incoming {kindText(c).toLowerCase()}</p>
          </div>
        </div>
        <div className="safe-bottom relative flex w-full items-end justify-around px-10 pb-6">
          <RoundButton icon="phone" iconClass="rotate-[135deg]" label="Decline" tone="danger" size="lg" onClick={() => callManager.reject()} />
          <RoundButton icon={c.video ? 'video' : 'phone'} label="Accept" tone="success" size="lg" disabled={c.accepting} onClick={() => callManager.accept()} />
        </div>
      </div>

      {/* Desktop: a compact card that does not block the app, so you can keep reading or finish a message */}
      <div role="alertdialog" aria-label={`Incoming ${kindText(c).toLowerCase()} from ${name}`} className="fixed right-4 top-4 z-[60] hidden w-[22rem] overflow-hidden rounded-3xl bg-[#14142b] text-white shadow-2xl ring-1 ring-white/10 md:block">
        <div className="flex items-center gap-3 p-4">
          <span className="relative grid place-items-center">
            <span aria-hidden className="call-ring absolute h-14 w-14 rounded-full border border-emerald-400/50" />
            <Avatar name={name} mediaId={c.peer?.avatarId} size="h-14 w-14 text-xl" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-base font-semibold">{name}</p>
            <p className="text-sm text-white/65">Incoming {kindText(c).toLowerCase()}…</p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-px bg-white/10">
          <button onClick={() => callManager.reject()} className="flex items-center justify-center gap-2 bg-[#14142b] py-3 text-sm font-semibold text-rose-400 hover:bg-white/5">
            <Icon name="phone" className="h-5 w-5 rotate-[135deg]" /> Decline
          </button>
          <button onClick={() => callManager.accept()} disabled={c.accepting} autoFocus className="flex items-center justify-center gap-2 bg-[#14142b] py-3 text-sm font-semibold text-emerald-400 hover:bg-white/5 disabled:opacity-60">
            <Icon name={c.video ? 'video' : 'phone'} className="h-5 w-5" /> Accept
          </button>
        </div>
      </div>
    </>
  );
}

// ---------------- Full screen ----------------
function useOutputDevices(open) {
  const [devices, setDevices] = useState([]);
  useEffect(() => {
    if (!open || !navigator.mediaDevices?.enumerateDevices) return;
    navigator.mediaDevices.enumerateDevices().then((d) => setDevices(d.filter((x) => x.kind === 'audiooutput'))).catch(() => {});
  }, [open]);
  return devices;
}

export function FullCall({ c }) {
  const navigate = useNavigate();
  const now = useTicker(c.phase === 'active');
  const [swap, setSwap] = useState(false);
  const [uiVisible, setUiVisible] = useState(true);
  const [menu, setMenu] = useState(false);
  const outputs = useOutputDevices(menu);
  const hideTimer = useRef(null);
  const big = useRef(null), small = useRef(null);

  const showRemoteVideo = c.video && c.phase === 'active' && !!c.remoteStream && !c.remoteVideoOff;
  const autoHide = c.video && c.phase === 'active';
  const poke = useCallback(() => {
    setUiVisible(true);
    clearTimeout(hideTimer.current);
    if (autoHide) hideTimer.current = setTimeout(() => setUiVisible(false), 4500); // video calls: controls fade so the picture is clear
  }, [autoHide]);
  useEffect(() => { poke(); return () => clearTimeout(hideTimer.current); }, [poke]);

  const bigStream = swap ? c.localStream : showRemoteVideo ? c.remoteStream : null;
  const smallStream = c.video && c.localStream && (swap ? (showRemoteVideo ? c.remoteStream : null) : c.localStream);
  useStream(big, bigStream); useStream(small, smallStream);
  const mirrorBig = swap, mirrorSmall = !swap;

  const ended = c.phase === 'ended';
  const hasVideoTrack = !!c.localStream?.getVideoTracks?.().length;
  const minimize = () => { setMenu(false); callManager.setMinimized(true); };
  const toChat = () => { minimize(); if (c.conversationId) navigate(`/app/c/${c.conversationId}`); };

  return (
    <div role="dialog" aria-modal="true" aria-label={`${kindText(c)} with ${c.peer?.displayName}`}
      onPointerMove={poke} onClick={poke} onFocus={poke} onKeyDown={(e) => { if (e.key === 'Escape' && !ended) minimize(); }}
      className="fixed inset-0 z-[60] flex flex-col overflow-hidden bg-[#07070f] text-white">
      <CallBackdrop peer={c.peer} />
      {bigStream && (
        <>
          <video ref={big} autoPlay playsInline muted className="absolute inset-0 h-full w-full object-cover" style={mirrorBig ? { transform: 'scaleX(-1)' } : undefined} />
          <div aria-hidden className="absolute inset-x-0 top-0 h-36 bg-gradient-to-b from-black/60 to-transparent" />
          <div aria-hidden className="absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-black/70 to-transparent" />
        </>
      )}

      <header className={`safe-top relative z-10 flex items-center justify-between gap-3 px-4 transition-opacity duration-300 ${uiVisible || !autoHide ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>
        <button onClick={minimize} disabled={ended} aria-label="Minimise call and keep using the app" title="Minimise (Esc)" className="grid h-11 w-11 place-items-center rounded-full bg-white/15 backdrop-blur hover:bg-white/25 disabled:opacity-0">
          <Icon name="chevronDown" className="h-6 w-6" />
        </button>
        {(showRemoteVideo || swap) && (
          <div className="min-w-0 text-center [text-shadow:0_1px_6px_rgba(0,0,0,.6)]">
            <p className="truncate font-semibold">{c.peer?.displayName}</p>
            <p role="status" aria-live="polite" className="text-sm text-white/85">{statusText(c, now)}{c.remoteMuted ? ' · muted' : ''}</p>
          </div>
        )}
        <div className="flex min-w-[2.75rem] justify-end">{c.phase === 'active' && <QualityPill quality={c.quality} />}</div>
      </header>

      {!showRemoteVideo && !swap && (
        <main className="relative z-10 flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
          <PeerHero peer={c.peer} ringing={isRinging(c)} />
          <div className="mt-4">
            <h2 className="text-3xl font-semibold">{c.peer?.displayName}</h2>
            <p role="status" aria-live="polite" className={`mt-1.5 text-lg ${ended ? 'text-white' : 'text-white/75'}`}>{statusText(c, now)}</p>
            {c.phase === 'active' && c.remoteMuted && <p className="mt-1 flex items-center justify-center gap-1.5 text-sm text-white/60"><Icon name="micOff" className="h-4 w-4" /> Muted</p>}
            {c.video && c.phase === 'active' && c.remoteVideoOff && <p className="mt-1 text-sm text-white/60">Their camera is off</p>}
            {c.error && <p role="alert" className="mx-auto mt-4 max-w-xs rounded-xl bg-rose-600/90 px-4 py-2 text-sm">{c.error}</p>}
          </div>
        </main>
      )}
      {(showRemoteVideo || swap) && <div className="flex-1" />}

      {c.video && smallStream && (
        <button onClick={() => setSwap((v) => !v)} aria-label="Swap your video and theirs" className={`absolute right-4 top-24 z-10 h-36 w-24 overflow-hidden rounded-2xl border border-white/25 bg-black shadow-xl md:h-44 md:w-32 ${c.cameraOff && !swap ? 'opacity-40' : ''}`}>
          <video ref={small} autoPlay playsInline muted className="h-full w-full object-cover" style={mirrorSmall ? { transform: 'scaleX(-1)' } : undefined} />
        </button>
      )}

      {!ended && (
        <div className={`safe-bottom relative z-10 px-4 transition-opacity duration-300 ${uiVisible || !autoHide ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>
          {menu && (
            <div role="menu" aria-label="Audio output" className="mx-auto mb-3 max-w-xs overflow-hidden rounded-2xl bg-[#1d1d3a]/95 text-sm shadow-xl backdrop-blur">
              {outputs.length === 0 && <p className="p-3 text-white/70">No other audio outputs found.</p>}
              {outputs.map((d) => (
                <button key={d.deviceId} role="menuitemradio" aria-checked={(c.outputId ?? 'default') === d.deviceId} onClick={() => { callManager.setOutput(d.deviceId); setMenu(false); }} className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left hover:bg-white/10">
                  <span className="truncate">{d.label || 'Audio output'}</span>{(c.outputId ?? 'default') === d.deviceId && <Icon name="check" className="h-4 w-4 text-emerald-400" />}
                </button>
              ))}
            </div>
          )}
          <div className="mx-auto flex max-w-md flex-wrap items-end justify-center gap-x-3 gap-y-4 rounded-[2rem] bg-black/25 px-3 py-4 backdrop-blur-md">
            {c.video && <RoundButton icon={c.cameraOff ? 'videoOff' : 'video'} label={c.cameraOff ? 'Camera off' : 'Camera'} active={c.cameraOff} toggle disabled={!hasVideoTrack} onClick={() => callManager.toggleCamera()} />}
            <RoundButton icon={c.muted ? 'micOff' : 'mic'} label={c.muted ? 'Unmute' : 'Mute'} active={c.muted} toggle onClick={() => callManager.toggleMute()} />
            {c.video && isTouch() && <RoundButton icon="flip" label="Flip" onClick={() => callManager.switchCamera()} />}
            {canPickOutput() && <RoundButton icon="volume" label="Speaker" active={menu} onClick={() => setMenu((v) => !v)} aria-haspopup="menu" aria-expanded={menu} />}
            {c.video && canPip() && showRemoteVideo && <RoundButton icon="pip" label="Pop out" onClick={() => big.current?.requestPictureInPicture?.().catch(() => {})} />}
            <RoundButton icon="message" label="Message" onClick={toChat} />
            <RoundButton icon="phone" iconClass="rotate-[135deg]" label="End" tone="danger" size="lg" onClick={() => callManager.end()} />
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------- Minimised: floating window (desktop / tablets) ----------------
export function FloatingCall({ c }) {
  const now = useTicker(true);
  const card = useRef(null), vid = useRef(null), drag = useRef(null);
  const [pos, setPos] = useState(loadFloatPos);
  const [live, setLive] = useState(null);
  const showVideo = c.video && c.phase === 'active' && !!c.remoteStream && !c.remoteVideoOff;
  const size = showVideo ? { w: 168, h: 232 } : { w: 296, h: 76 };
  useStream(vid, showVideo ? c.remoteStream : null);
  const ended = c.phase === 'ended';

  const down = (e) => {
    if (e.target.closest('button')) return;
    const r = card.current.getBoundingClientRect();
    drag.current = { sx: e.clientX, sy: e.clientY, ox: r.left, oy: r.top, moved: false };
    card.current.setPointerCapture?.(e.pointerId);
  };
  const move = (e) => {
    const d = drag.current; if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (Math.abs(dx) + Math.abs(dy) > 5) d.moved = true;
    if (d.moved) setLive({ x: d.ox + dx, y: d.oy + dy });
  };
  const up = () => {
    const d = drag.current; drag.current = null;
    if (!d) return;
    if (!d.moved) { callManager.setMinimized(false); return; } // a tap expands the call
    const next = snapFloat({ x: live?.x ?? d.ox, y: live?.y ?? d.oy, w: size.w, h: size.h, vw: window.innerWidth, vh: window.innerHeight });
    setPos(next); saveFloatPos(next); setLive(null);
  };

  const style = live ? { left: live.x, top: live.y } : floatStyle(pos, size, typeof window === 'undefined' ? 1024 : window.innerWidth, typeof window === 'undefined' ? 768 : window.innerHeight, FLOAT_MARGIN);
  return (
    <div ref={card} role="region" aria-label={`${kindText(c)} in progress with ${c.peer?.displayName}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      style={{ ...style, width: size.w, height: size.h, touchAction: 'none' }}
      className={`fixed z-[55] hidden select-none overflow-hidden rounded-2xl bg-[#14142b] text-white shadow-2xl ring-1 ring-white/15 md:block ${live ? 'cursor-grabbing' : 'cursor-grab'} ${live ? '' : 'transition-[top,left,right] duration-200'}`}>
      {showVideo ? (
        <>
          <video ref={vid} autoPlay playsInline muted className="absolute inset-0 h-full w-full object-cover" />
          <div aria-hidden className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/75 to-transparent" />
          <div className="absolute inset-x-0 top-0 flex items-center justify-between px-3 py-2 text-xs [text-shadow:0_1px_4px_rgba(0,0,0,.7)]"><span className="truncate font-semibold">{c.peer?.displayName}</span><span className="tabular-nums">{statusText(c, now)}</span></div>
          <div className="absolute inset-x-0 bottom-2 flex items-center justify-center gap-2">
            <MiniBtn icon={c.muted ? 'micOff' : 'mic'} label={c.muted ? 'Unmute' : 'Mute'} active={c.muted} onClick={() => callManager.toggleMute()} />
            <MiniBtn icon="maximize" label="Expand call" onClick={() => callManager.setMinimized(false)} />
            <MiniBtn icon="phone" iconClass="rotate-[135deg]" label="End call" danger onClick={() => callManager.end()} />
          </div>
        </>
      ) : (
        <div className="flex h-full items-center gap-3 px-3">
          <span className={`rounded-full ${c.phase === 'active' ? 'call-live' : ''}`}><Avatar name={c.peer?.displayName} mediaId={c.peer?.avatarId} size="h-11 w-11" /></span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{c.peer?.displayName}</p>
            <p role="status" className="truncate text-xs tabular-nums text-white/70">{statusText(c, now)}</p>
          </div>
          {!ended && <>
            <MiniBtn icon={c.muted ? 'micOff' : 'mic'} label={c.muted ? 'Unmute' : 'Mute'} active={c.muted} onClick={() => callManager.toggleMute()} />
            <MiniBtn icon="maximize" label="Expand call" onClick={() => callManager.setMinimized(false)} />
            <MiniBtn icon="phone" iconClass="rotate-[135deg]" label="End call" danger onClick={() => callManager.end()} />
          </>}
        </div>
      )}
    </div>
  );
}

function MiniBtn({ icon, label, onClick, active, danger, iconClass = '' }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label}
      className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${danger ? 'bg-rose-600 hover:bg-rose-500' : active ? 'bg-white text-slate-900' : 'bg-white/15 hover:bg-white/25'}`}>
      <Icon name={icon} className={`h-[18px] w-[18px] ${iconClass}`} />
    </button>
  );
}

// ---------------- Minimised: "return to call" bar (phones) ----------------
export function CallBar({ c }) {
  const now = useTicker(true);
  const ended = c.phase === 'ended';
  return (
    <div role="region" aria-label={`${kindText(c)} in progress`} className={`safe-top flex shrink-0 items-center gap-2 px-3 pb-2 text-white md:hidden ${ended ? 'bg-slate-700' : 'bg-gradient-to-r from-emerald-600 to-teal-600'}`}>
      <button onClick={() => callManager.setMinimized(false)} disabled={ended} className="flex min-w-0 flex-1 items-center gap-2.5 py-1 text-left" aria-label="Return to call">
        <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/20 ${c.phase === 'active' ? 'call-live' : ''}`}><Icon name={c.video ? 'video' : 'phone'} className="h-4 w-4" /></span>
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-sm font-semibold">{ended ? statusText(c, now) : `Tap to return to call · ${c.peer?.displayName}`}</span>
          {!ended && <span className="block text-xs tabular-nums text-white/85">{statusText(c, now)}</span>}
        </span>
      </button>
      {!ended && <>
        <MiniBtn icon={c.muted ? 'micOff' : 'mic'} label={c.muted ? 'Unmute' : 'Mute'} active={c.muted} onClick={() => callManager.toggleMute()} />
        <MiniBtn icon="phone" iconClass="rotate-[135deg]" label="End call" danger onClick={() => callManager.end()} />
      </>}
    </div>
  );
}
