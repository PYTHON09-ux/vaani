import { useState } from 'react';
import { useSelector } from 'react-redux';
import { applyUpdate, useOnline, usePwa } from '../../pwa/pwa.js';
import { isStandalone } from '../../services/push.js';

const SNOOZE_KEY = 'vaani-install-snoozed-until';
const snoozed = () => { try { return Number(localStorage.getItem(SNOOZE_KEY)) > Date.now(); } catch { return false; } };

export default function PwaBanners() {
  const online = useOnline();
  const connected = useSelector((s) => s.chat.connected);
  const { updateReady, canInstall, promptInstall } = usePwa();
  const [hideInstall, setHideInstall] = useState(snoozed);
  const bar = 'flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm';
  return (
    <div className="shrink-0">
      {!online && <p role="status" className={`${bar} bg-amber-100 text-amber-900`}>You're offline. Messages you write are saved on this device and will send when you're back online.</p>}
      {online && !connected && <p role="status" className={`${bar} bg-bg text-muted`}>Reconnecting…</p>}
      {updateReady && (
        <div role="status" className={`${bar} bg-brand text-brand-ink`}>
          <span>A new version of Vaani is ready.</span>
          <button onClick={applyUpdate} className="rounded-lg bg-white/90 px-3 py-1 font-semibold text-[#14142b]">Update now</button>
        </div>
      )}
      {canInstall && !hideInstall && !isStandalone() && (
        <div className={`${bar} bg-surface text-ink`}>
          <span>Install Vaani for quick access and notifications.</span>
          <span className="flex gap-2">
            <button onClick={() => { try { localStorage.setItem(SNOOZE_KEY, String(Date.now() + 14 * 864e5)); } catch { /* ignore */ } setHideInstall(true); }} className="rounded-lg px-3 py-1 text-muted">Not now</button>
            <button onClick={promptInstall} className="rounded-lg bg-brand px-3 py-1 font-semibold text-brand-ink">Install</button>
          </span>
        </div>
      )}
    </div>
  );
}
