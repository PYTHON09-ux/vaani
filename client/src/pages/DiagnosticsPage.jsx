import { useCallback, useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import { directSocketUrl, getSocket, socketMode } from '../services/socket.js';
import { runDiagnostics } from '../services/diagnostics.js';
import { Spinner } from '../components/common/ui.jsx';

export default function DiagnosticsPage() {
  const lastSocketError = useSelector((s) => s.chat.connectionError);
  const connected = useSelector((s) => s.chat.connected);
  const [results, setResults] = useState(null);
  const [busy, setBusy] = useState(false);
  const [candidate, setCandidate] = useState('');

  const run = useCallback(async () => {
    setBusy(true);
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration('/').catch(() => null) : null;
    setResults(await runDiagnostics({ directUrl: candidate.trim() || directSocketUrl(), mode: socketMode(), origin: location.origin, online: navigator.onLine !== false, socket: getSocket(), lastSocketError, sw: reg?.active ? (navigator.serviceWorker.controller ? 'controlling this page' : 'installed') : null }));
    setBusy(false);
  }, [lastSocketError, candidate]);
  useEffect(() => { run(); }, [connected]); // eslint-disable-line react-hooks/exhaustive-deps (the candidate address is only tested when you press the button)

  const resetCache = async () => {
    if (!window.confirm('Reset the app cache and reload? You stay signed in; unsent drafts and queued messages are kept.')) return;
    const regs = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistrations() : [];
    await Promise.all(regs.map((r) => r.unregister()));
    await Promise.all((await caches.keys()).map((k) => caches.delete(k)));
    location.reload();
  };

  return (
    <div className="mx-auto max-w-2xl p-6">
      <h1 className="font-display text-2xl font-semibold">Connection check</h1>
      <p className="mt-1 text-muted">Runs a few quick tests to find out why messages or live updates aren't working. Nothing is sent or changed.</p>
      <div className="mt-4 flex gap-2">
        <button onClick={run} disabled={busy} className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-brand-ink disabled:opacity-60">{busy ? 'Checking…' : 'Run again'}</button>
        <button onClick={resetCache} className="rounded-xl border border-line px-4 py-2 text-sm font-semibold">Reset app cache</button>
      </div>
      <div className="mt-6 rounded-2xl border border-line bg-surface p-4">
        <label htmlFor="direct" className="font-semibold">Test a direct backend address</label>
        <p className="mt-1 text-sm text-muted">If live updates fail through the website's proxy, try your backend's own address, for example <code>https://your-app.up.railway.app</code>. This only tests; nothing changes until you set <code>VITE_SOCKET_URL</code> and redeploy.</p>
        <div className="mt-2 flex gap-2">
          <input id="direct" value={candidate} onChange={(e) => setCandidate(e.target.value)} placeholder="https://…" autoCapitalize="none" spellCheck={false} className="min-h-10 min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 text-sm outline-none focus:border-brand" />
          <button onClick={run} disabled={busy || !candidate.trim()} className="rounded-xl border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50">Test</button>
        </div>
      </div>
      {!results && <div className="mt-6 text-brand"><Spinner className="h-5 w-5" /></div>}
      <ul className="mt-6 space-y-3">
        {results?.map((r) => (
          <li key={r.id} className="rounded-2xl border border-line bg-surface p-4">
            <p className="font-semibold"><span aria-hidden className={r.ok ? 'text-emerald-600' : 'text-danger'}>{r.ok ? '✔' : '✘'}</span> <span className="sr-only">{r.ok ? 'Passed:' : 'Failed:'}</span> {r.title}</p>
            <p className="mt-0.5 break-words text-sm text-muted">{r.detail}</p>
            {r.hint && <p className="mt-2 rounded-lg bg-bg p-2 text-sm">{r.hint}</p>}
          </li>
        ))}
      </ul>
      {results && <p className="mt-4 break-all text-xs text-muted">This site address: {results.origin}</p>}
    </div>
  );
}
