import { useEffect, useRef, useState } from 'react';
import { useMediaUrl } from '../../hooks/useMediaUrl.js';
import { downloadFile, getMediaUrl } from '../../services/media.js';
import { formatDuration, formatSize } from '../../utils/files.js';
import Icon from '../common/Icon.jsx';

function Lightbox({ src, name, onClose }) {
  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={name} onClick={onClose} className="fixed inset-0 z-50 grid place-items-center bg-black/85 p-4">
      <button onClick={onClose} aria-label="Close" autoFocus className="absolute right-4 top-4 rounded-full bg-white/15 px-3 py-1.5 text-white">✕</button>
      <img src={src} alt={name} onClick={(e) => e.stopPropagation()} className="max-h-full max-w-full rounded-lg object-contain" />
    </div>
  );
}

function ImageThumb({ a }) {
  const { url, error } = useMediaUrl(a.id);
  const [open, setOpen] = useState(false);
  if (error) return <div className="grid h-32 w-48 place-items-center rounded-xl bg-bg text-xs text-muted">Image unavailable</div>;
  if (!url) return <div aria-label="Loading image" className="h-40 w-52 animate-pulse rounded-xl bg-bg" />;
  return (
    <>
      <button onClick={() => setOpen(true)} aria-label={`Open image ${a.name}`} className="block overflow-hidden rounded-xl">
        <img src={url} alt={a.name} loading="lazy" className="max-h-72 w-full max-w-[16rem] object-cover" />
      </button>
      {open && <Lightbox src={url} name={a.name} onClose={() => setOpen(false)} />}
    </>
  );
}

function VideoPlayer({ a }) {
  const { url, error } = useMediaUrl(a.id);
  if (error) return <div className="rounded-xl bg-bg p-3 text-xs text-muted">Video unavailable</div>;
  if (!url) return <div aria-label="Loading video" className="h-40 w-56 animate-pulse rounded-xl bg-bg" />;
  return <video src={url} controls preload="metadata" playsInline aria-label={a.name} className="max-h-72 w-full max-w-[18rem] rounded-xl bg-black" />;
}

export function Waveform({ peaks, progress = 0, className = '' }) {
  const bars = peaks?.length ? peaks : Array.from({ length: 32 }, () => 30);
  return (
    <div aria-hidden className={`flex h-8 items-center gap-[2px] ${className}`}>
      {bars.map((p, i) => <span key={i} style={{ height: `${Math.max(12, p)}%` }} className={`w-[3px] rounded-full ${i / bars.length < progress ? 'bg-current' : 'bg-current opacity-35'}`} />)}
    </div>
  );
}

function VoiceNote({ a }) {
  const audio = useRef(null);
  const [src, setSrc] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [err, setErr] = useState(false);

  const toggle = async () => {
    try {
      if (!src) { const d = await getMediaUrl(a.id); setSrc(d.url); setTimeout(() => audio.current?.play(), 0); return; }
      if (audio.current.paused) await audio.current.play(); else audio.current.pause();
    } catch { setErr(true); }
  };
  return (
    <div className="flex w-56 items-center gap-3">
      <button onClick={toggle} aria-label={playing ? 'Pause voice message' : 'Play voice message'} className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-current/15">
        <Icon name={playing ? 'pause' : 'play'} className={`h-4 w-4 ${playing ? '' : 'translate-x-px'}`} />
      </button>
      <div className="min-w-0 flex-1">
        <Waveform peaks={a.waveform} progress={progress} />
        <p className="text-[11px] opacity-80">{err ? 'Could not play' : formatDuration(a.durationMs)}</p>
      </div>
      {src && <audio ref={audio} src={src} preload="auto" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { setPlaying(false); setProgress(0); }}
        onTimeUpdate={(e) => setProgress(e.target.duration ? e.target.currentTime / e.target.duration : 0)} onError={() => setErr(true)} />}
    </div>
  );
}

function AudioFile({ a }) {
  const { url } = useMediaUrl(a.id);
  return <div className="w-56"><p className="mb-1 truncate text-sm">{a.name}</p>{url ? <audio src={url} controls preload="none" className="w-full" /> : <div className="h-10 animate-pulse rounded bg-bg" />}</div>;
}

function FileCard({ a }) {
  const [progress, setProgress] = useState(null);
  const [err, setErr] = useState('');
  const get = async () => {
    setErr(''); setProgress(0);
    try { await downloadFile(a.id, setProgress); } catch (e) { setErr(e.message); }
    setProgress(null);
  };
  return (
    <div className="flex w-60 items-center gap-3 rounded-xl bg-current/10 p-3">
      <span aria-hidden className="text-2xl">{a.kind === 'document' ? '📄' : '📎'}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{a.name}</p>
        <p className="text-xs opacity-80">{err || (progress !== null ? `Downloading ${Math.round(progress * 100)}%` : formatSize(a.size))}</p>
      </div>
      <button onClick={get} disabled={progress !== null} aria-label={`Download ${a.name}`} className="rounded-lg px-2 py-1 text-sm font-semibold underline disabled:opacity-50">Save</button>
    </div>
  );
}

export default function Attachments({ items }) {
  if (!items?.length) return null;
  return (
    <div className="mb-1.5 flex flex-col gap-1.5">
      {items.map((a) => {
        if (a.voice) return <VoiceNote key={a.id} a={a} />;
        if (a.kind === 'image') return <ImageThumb key={a.id} a={a} />;
        if (a.kind === 'video') return <VideoPlayer key={a.id} a={a} />;
        if (a.kind === 'audio') return <AudioFile key={a.id} a={a} />;
        return <FileCard key={a.id} a={a} />;
      })}
    </div>
  );
}
