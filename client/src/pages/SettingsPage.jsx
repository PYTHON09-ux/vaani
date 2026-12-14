import { Link } from 'react-router-dom';
import { usePwa } from '../pwa/pwa.js';
import { isIOS, isStandalone } from '../services/push.js';

function Row({ to, title, desc }) {
  return <Link to={to} className="block rounded-2xl border border-line bg-surface p-4 hover:bg-bg"><p className="font-semibold">{title}</p><p className="text-sm text-muted">{desc}</p></Link>;
}

export default function SettingsPage() {
  const { canInstall, promptInstall } = usePwa();
  const standalone = isStandalone();
  return (
    <div className="mx-auto max-w-2xl p-6">
      <h1 className="font-display text-2xl font-semibold">Settings</h1>
      <div className="mt-6 space-y-3">
        <Row to="/app/profile" title="Profile" desc="Your photo, name and about." />
        <Row to="/app/settings/notifications" title="Notifications" desc="Push alerts, previews and what to be notified about." />
        <Row to="/app/settings/devices" title="Devices" desc="Where you're signed in." />
        <Row to="/app/settings/diagnostics" title="Connection check" desc="Find out why live updates or messages are not working." />
        <section className="rounded-2xl border border-line bg-surface p-4">
          <p className="font-semibold">Install the app</p>
          {standalone ? <p className="text-sm text-muted">Vaani is installed on this device.</p>
            : canInstall ? <><p className="text-sm text-muted">Add Vaani to your home screen or desktop.</p><button onClick={promptInstall} className="mt-3 rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-brand-ink">Install Vaani</button></>
            : isIOS() ? <p className="text-sm text-muted">On iPhone and iPad: tap the Share button in Safari, then “Add to Home Screen”. Notifications only work after installing this way.</p>
            : <p className="text-sm text-muted">Use your browser's menu and choose “Install Vaani” or “Add to Home screen”. If you don't see the option, your browser may not support installing this app.</p>}
        </section>
      </div>
    </div>
  );
}
