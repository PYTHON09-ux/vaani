import { useCallback, useEffect, useState } from 'react';
import { api, toPlainError } from '../services/api.js';
import { currentSubscription, disablePush, enablePush, pushState } from '../services/push.js';
import { Spinner } from '../components/common/ui.jsx';

const PREVIEWS = [
  ['generic', 'Generic', 'Shows only “New message”. Most private (default).'],
  ['sender', 'Sender only', 'Shows who wrote, not what.'],
  ['full', 'Full preview', 'Shows the sender and the start of the message on your lock screen.'],
  ['none', 'No details', 'Shows only that something happened.'],
];
const HINT = {
  unsupported: "This browser can't receive push notifications.",
  'needs-install': 'On iPhone and iPad, notifications work only after you add Vaani to your Home Screen (Share → Add to Home Screen) and open it from there.',
  denied: 'Notifications are blocked for this site. Allow them in your browser or site settings, then reload.',
};

function Toggle({ id, label, desc, checked, onChange, disabled }) {
  return (
    <li className="flex items-center justify-between gap-4 py-3">
      <label htmlFor={id}><span className="block font-medium">{label}</span>{desc && <span className="block text-sm text-muted">{desc}</span>}</label>
      <input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5 shrink-0 accent-[var(--brand)]" />
    </li>
  );
}

export default function NotificationsPage() {
  const [settings, setSettings] = useState(null);
  const [cfg, setCfg] = useState(null);
  const [subscribed, setSubscribed] = useState(false);
  const [state, setState] = useState(pushState());
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState({ type: '', text: '' });

  const refresh = useCallback(async () => {
    try {
      const [s, c, sub] = await Promise.all([api('/notifications/settings'), api('/notifications/config'), currentSubscription().catch(() => null)]);
      setSettings(s.settings); setCfg(c); setSubscribed(!!sub); setState(pushState());
    } catch (e) { setMsg({ type: 'err', text: toPlainError(e).message }); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  const run = async (key, fn, ok) => {
    setBusy(key); setMsg({ type: '', text: '' });
    try { await fn(); await refresh(); if (ok) setMsg({ type: 'ok', text: ok }); } catch (e) { setMsg({ type: 'err', text: e.message || toPlainError(e).message }); await refresh(); }
    setBusy('');
  };
  const save = (patch) => run('save', async () => setSettings((await api('/notifications/settings', { method: 'PUT', body: patch })).settings));
  const supported = !['unsupported', 'needs-install'].includes(state);

  if (!settings || !cfg) return <div className="p-8 text-brand"><Spinner className="h-5 w-5" /></div>;
  return (
    <div className="mx-auto max-w-2xl p-6">
      <h1 className="font-display text-2xl font-semibold">Notifications</h1>
      <p className="mt-1 text-muted">Alerts for messages and calls when Vaani isn't open.</p>

      <section className="mt-6 rounded-2xl border border-line bg-surface p-4" aria-labelledby="dev-notif">
        <h2 id="dev-notif" className="font-semibold">This device</h2>
        {!cfg.pushAvailable && <p className="mt-1 text-sm text-muted">Push notifications aren't enabled on this server yet.</p>}
        {HINT[state] && cfg.pushAvailable && <p className="mt-1 text-sm text-muted">{HINT[state]}</p>}
        {cfg.pushAvailable && supported && state !== 'denied' && (
          <div className="mt-3 flex flex-wrap gap-2">
            {subscribed
              ? <><button onClick={() => run('off', disablePush, 'Notifications turned off on this device.')} disabled={!!busy} className="rounded-xl border border-line px-4 py-2 text-sm font-semibold">Turn off on this device</button>
                  <button onClick={() => run('test', async () => { const r = await api('/notifications/test', { method: 'POST' }); if (!r.delivered) throw new Error('No notification was sent. Try turning notifications off and on again.'); }, 'Test sent. You should see it shortly (it may be hidden while this tab is in focus).')} disabled={!!busy} className="rounded-xl border border-line px-4 py-2 text-sm font-semibold">Send a test</button></>
              : <button onClick={() => run('on', enablePush, 'Notifications are on for this device.')} disabled={!!busy} className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-brand-ink">{busy === 'on' ? 'Enabling…' : 'Turn on notifications'}</button>}
          </div>
        )}
        <p role="status" aria-live="polite" className={`mt-3 text-sm ${msg.type === 'err' ? 'text-danger' : 'text-muted'}`}>{msg.text}</p>
      </section>

      <section className="mt-4 rounded-2xl border border-line bg-surface px-4" aria-labelledby="what-notif">
        <h2 id="what-notif" className="pt-4 font-semibold">What to notify me about</h2>
        <ul className="divide-y divide-line">
          <Toggle id="n-enabled" label="All notifications" desc="Master switch for every device." checked={settings.enabled} onChange={(v) => save({ enabled: v })} disabled={busy === 'save'} />
          <Toggle id="n-msg" label="Messages" desc="One-to-one chats." checked={settings.messages} onChange={(v) => save({ messages: v })} disabled={!settings.enabled || busy === 'save'} />
          <Toggle id="n-grp" label="Groups" desc="Mentions of your @username still notify you." checked={settings.groups} onChange={(v) => save({ groups: v })} disabled={!settings.enabled || busy === 'save'} />
          <Toggle id="n-call" label="Calls" desc="Incoming and missed calls." checked={settings.calls} onChange={(v) => save({ calls: v })} disabled={!settings.enabled || busy === 'save'} />
        </ul>
        <p className="pb-3 text-xs text-muted">You can also mute a single chat from its info panel.</p>
      </section>

      <fieldset className="mt-4 rounded-2xl border border-line bg-surface p-4">
        <legend className="px-1 font-semibold">Notification previews</legend>
        <p className="mb-2 text-sm text-muted">Message text is never sent through Google, Apple or Mozilla's push servers. Your device fetches what to show from Vaani, using your choice here.</p>
        <div className="space-y-2">
          {PREVIEWS.map(([val, title, desc]) => (
            <label key={val} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${settings.preview === val ? 'border-brand bg-bg' : 'border-line'}`}>
              <input type="radio" name="preview" value={val} checked={settings.preview === val} onChange={() => save({ preview: val })} disabled={busy === 'save'} className="mt-1 accent-[var(--brand)]" />
              <span><span className="block font-medium">{title}</span><span className="block text-sm text-muted">{desc}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
