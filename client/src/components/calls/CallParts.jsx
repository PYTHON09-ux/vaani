import { useEffect, useRef, useState } from 'react';
import Icon, { SignalBars } from '../common/Icon.jsx';
import { Avatar } from '../common/ui.jsx';
import { useMediaUrl } from '../../hooks/useMediaUrl.js';
import { formatDuration } from '../../utils/files.js';

// Re-renders once a second while `on` (used for call timers).
export function useTicker(on) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { if (!on) return undefined; setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [on]);
  return now;
}

// Attaches a MediaStream to a <video>/<audio> element.
export function useStream(ref, stream) {
  useEffect(() => { const el = ref.current; if (el && el.srcObject !== (stream ?? null)) el.srcObject = stream ?? null; }, [ref, stream]);
}

export const isRinging = (c) => ['starting', 'outgoing', 'connecting'].includes(c.phase);

export function statusText(c, now) {
  if (c.phase === 'ended') return c.endedText ?? 'Call ended';
  if (c.phase === 'starting') return 'Starting…';
  if (c.phase === 'outgoing') return c.viaPush ? `Waiting for ${c.peer?.displayName ?? 'them'} to open Vaani…` : 'Calling…';
  if (c.phase === 'connecting') return 'Connecting…';
  if (c.reconnecting) return 'Reconnecting…';
  return formatDuration(now - (c.startedAt ?? now));
}

// Round call control with a label underneath (Telegram/WhatsApp style).
export function RoundButton({ icon, label, onClick, active = false, toggle = false, tone = 'glass', size = 'md', disabled = false, iconClass = '', hideLabel = false, ...rest }) {
  const tones = {
    glass: active ? 'bg-white text-slate-900' : 'bg-white/15 text-white hover:bg-white/25',
    danger: 'bg-rose-600 text-white hover:bg-rose-500',
    success: 'bg-emerald-500 text-white hover:bg-emerald-400',
  };
  const dim = size === 'lg' ? 'h-16 w-16' : 'h-14 w-14';
  return (
    <div className="flex w-[4.75rem] flex-col items-center gap-1.5">
      <button type="button" onClick={onClick} disabled={disabled} aria-label={label} aria-pressed={toggle ? active : undefined} title={label}
        className={`${dim} grid place-items-center rounded-full backdrop-blur transition active:scale-95 disabled:opacity-40 ${tones[tone]}`} {...rest}>
        <Icon name={icon} className={`${size === 'lg' ? 'h-7 w-7' : 'h-6 w-6'} ${iconClass}`} />
      </button>
      {!hideLabel && <span className="text-[11px] font-medium text-white/80">{label}</span>}
    </div>
  );
}

// Avatar with soft expanding rings while the call is being set up.
export function PeerHero({ peer, ringing, size = 'h-32 w-32', text = 'text-5xl' }) {
  return (
    <div className="relative grid place-items-center">
      {ringing && ['call-ring', 'call-ring call-ring-2', 'call-ring call-ring-3'].map((cls, i) => <span key={i} aria-hidden className={`${cls} absolute rounded-full border border-white/30 bg-white/10 ${size}`} />)}
      <div className={`relative rounded-full ring-4 ring-white/15 ${ringing ? '' : 'shadow-2xl shadow-black/40'}`}>
        <Avatar name={peer?.displayName} mediaId={peer?.avatarId} size={`${size} ${text}`} />
      </div>
    </div>
  );
}

// Blurred avatar + deep gradient behind everything on a call screen.
export function CallBackdrop({ peer }) {
  const { url } = useMediaUrl(peer?.avatarId);
  return (
    <>
      {url && <div aria-hidden className="absolute inset-0 scale-125 bg-cover bg-center opacity-40 blur-3xl" style={{ backgroundImage: `url(${url})` }} />}
      <div aria-hidden className="absolute inset-0 bg-gradient-to-b from-[#232358]/85 via-[#12122e]/92 to-[#07070f]" />
    </>
  );
}

export function QualityPill({ quality }) {
  const q = { good: ['Good', 3, 'text-emerald-400'], fair: ['Fair', 2, 'text-amber-400'], poor: ['Poor', 1, 'text-rose-400'] }[quality];
  if (!q) return null;
  return (
    <span role="status" aria-label={`${q[0]} connection`} className="flex items-center gap-1.5 rounded-full bg-black/35 px-2.5 py-1 text-xs text-white backdrop-blur">
      <span className={q[2]}><SignalBars level={q[1]} className="h-3.5 w-4" /></span>{q[0]}
    </span>
  );
}
