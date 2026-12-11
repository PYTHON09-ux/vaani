import { useCallback, useEffect, useState } from 'react';
import { api } from '../../services/api.js';
import { Spinner } from '../common/ui.jsx';

const img = (id) => `/api/stickers/${id}/image`;

export default function StickerPicker({ onPick }) {
  const [lib, setLib] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('recent');
  const [q, setQ] = useState('');
  const [found, setFound] = useState(null);

  const load = useCallback(() => api('/stickers/library').then(setLib).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!q.trim()) { setFound(null); return undefined; }
    const id = setTimeout(() => api(`/stickers/search?q=${encodeURIComponent(q.trim())}`).then((d) => setFound(d.stickers)).catch(() => setFound([])), 250);
    return () => clearTimeout(id);
  }, [q]);

  if (error) return <Shell><p role="alert" className="p-4 text-sm text-danger">{error}</p></Shell>;
  if (!lib) return <Shell><div className="p-6 text-brand"><Spinner /></div></Shell>;

  const all = new Map(lib.packs.flatMap((p) => p.stickers.map((s) => [s.id, s])));
  const installed = lib.packs.filter((p) => p.installed);
  const favSet = new Set(lib.favorites);
  const pick = (s) => onPick(s);
  const toggleFav = async (s) => { await api(`/stickers/${s.id}/favorite`, { method: favSet.has(s.id) ? 'DELETE' : 'PUT' }).catch(() => {}); load(); };
  const togglePack = async (p) => { await api(`/stickers/packs/${p.id}/install`, { method: p.installed ? 'DELETE' : 'PUT' }).catch(() => {}); load(); };

  let list = [];
  if (found) list = found;
  else if (tab === 'recent') list = lib.recents.map((id) => all.get(id)).filter(Boolean);
  else if (tab === 'fav') list = lib.favorites.map((id) => all.get(id)).filter(Boolean);
  else list = lib.packs.find((p) => p.id === tab)?.stickers ?? [];

  const tabCls = (on) => `shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium ${on ? 'bg-brand text-brand-ink' : 'hover:bg-bg'}`;
  return (
    <Shell>
      <label htmlFor="sticker-search" className="sr-only">Search stickers</label>
      <input id="sticker-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search stickers" className="mb-2 min-h-9 w-full rounded-lg border border-line bg-bg px-3 text-sm outline-none focus:border-brand" />
      <div className="mb-2 flex gap-1 overflow-x-auto" role="tablist">
        <button role="tab" aria-selected={tab === 'recent'} onClick={() => { setTab('recent'); setQ(''); }} className={tabCls(tab === 'recent')}>Recent</button>
        <button role="tab" aria-selected={tab === 'fav'} onClick={() => { setTab('fav'); setQ(''); }} className={tabCls(tab === 'fav')}>★ Favorites</button>
        {installed.map((p) => <button key={p.id} role="tab" aria-selected={tab === p.id} onClick={() => { setTab(p.id); setQ(''); }} className={tabCls(tab === p.id)}>{p.name}</button>)}
        <button role="tab" aria-selected={tab === 'manage'} onClick={() => { setTab('manage'); setQ(''); }} className={tabCls(tab === 'manage')}>＋ Packs</button>
      </div>
      {tab === 'manage' && !found ? (
        <ul className="max-h-48 space-y-1 overflow-y-auto">
          {lib.packs.map((p) => (
            <li key={p.id} className="flex items-center justify-between rounded-lg bg-bg px-3 py-2 text-sm">
              <span><b>{p.name}</b> <span className="text-muted">· {p.category} · {p.stickers.length}</span></span>
              <button onClick={() => togglePack(p)} className="font-semibold text-brand">{p.installed ? 'Remove' : 'Add'}</button>
            </li>
          ))}
        </ul>
      ) : list.length === 0 ? (
        <p className="p-4 text-center text-sm text-muted">{found ? 'No stickers match.' : tab === 'recent' ? 'Stickers you send appear here.' : tab === 'fav' ? 'Tap ★ on a sticker to save it.' : 'Empty pack.'}</p>
      ) : (
        <div className="grid max-h-48 grid-cols-4 gap-2 overflow-y-auto">
          {list.map((s) => (
            <div key={s.id} className="group relative">
              <button onClick={() => pick(s)} aria-label={`Send sticker: ${s.label}`} className="block rounded-lg p-1 hover:bg-bg"><img src={img(s.id)} alt="" loading="lazy" className="h-16 w-16" /></button>
              <button onClick={() => toggleFav(s)} aria-label={favSet.has(s.id) ? 'Remove favorite' : 'Add favorite'} aria-pressed={favSet.has(s.id)} className="absolute right-0 top-0 rounded-full bg-surface/90 px-1 text-xs text-marigold opacity-0 focus:opacity-100 group-hover:opacity-100 max-md:opacity-70">{favSet.has(s.id) ? '★' : '☆'}</button>
            </div>
          ))}
        </div>
      )}
    </Shell>
  );
}

const Shell = ({ children }) => <div role="dialog" aria-label="Sticker picker" className="absolute bottom-full left-0 z-30 mb-2 w-80 max-w-[90vw] rounded-2xl border border-line bg-surface p-3 shadow-xl">{children}</div>;
