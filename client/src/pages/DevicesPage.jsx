import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api.js';
import { Button, Spinner } from '../components/common/ui.jsx';

const ago = (iso) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};

export default function DevicesPage() {
  const [devices, setDevices] = useState(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    try { setDevices((await api('/devices')).devices); setError(''); } catch (e) { setError(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const revoke = async (id) => {
    setBusyId(id);
    try { await api(`/devices/${id}`, { method: 'DELETE' }); await load(); } catch (e) { setError(e.message); }
    setBusyId(null);
  };
  const revokeOthers = async () => {
    setBusyId('all');
    try { await api('/devices/logout-others', { method: 'POST' }); await load(); } catch (e) { setError(e.message); }
    setBusyId(null);
  };

  const others = devices?.filter((d) => !d.current).length ?? 0;

  return (
    <div className="mx-auto max-w-2xl p-6">
      <h1 className="font-display text-2xl font-semibold">Devices</h1>
      <p className="mt-1 text-muted">Where you're signed in. Sign out anything you don't recognise.</p>
      {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
      {!devices && !error && <div className="mt-8 text-brand"><Spinner className="h-5 w-5" /></div>}
      <ul className="mt-6 space-y-3">
        {devices?.map((d) => (
          <li key={d.id} className="flex items-center justify-between gap-4 rounded-2xl border border-line bg-surface p-4">
            <div className="min-w-0">
              <p className="truncate font-semibold">{d.label}{d.current && <span className="ml-2 rounded-full bg-marigold px-2 py-0.5 text-xs font-semibold text-[#14142b]">This device</span>}</p>
              <p className="text-sm text-muted">{d.ip} · active {ago(d.lastActiveAt)}</p>
            </div>
            {!d.current && <Button variant="danger" loading={busyId === d.id} onClick={() => revoke(d.id)}>Sign out</Button>}
          </li>
        ))}
      </ul>
      {others > 0 && <Button variant="ghost" loading={busyId === 'all'} onClick={revokeOthers} className="mt-6">Sign out all other devices</Button>}
    </div>
  );
}
