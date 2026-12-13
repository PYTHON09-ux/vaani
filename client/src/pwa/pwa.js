import { useEffect, useState, useSyncExternalStore } from 'react';

// Service worker registration, update handling, install prompt and online status for the UI.
const listeners = new Set();
let state = { updateReady: false, installEvent: null, installed: false };
const set = (patch) => { state = { ...state, ...patch }; listeners.forEach((l) => l()); };
const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
let waiting = null;
let reloading = false;

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return; // dev builds never run a worker, so stale caches can't confuse development
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
      const flag = (w) => { waiting = w; set({ updateReady: true }); };
      if (reg.waiting && navigator.serviceWorker.controller) flag(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) flag(w); });
      });
      const check = () => reg.update().catch(() => {});
      setInterval(check, 60 * 60 * 1000);
      document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check());
    } catch { /* unsupported or blocked: the app works without a worker */ }
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloading && state.updateReady) { reloading = true; location.reload(); } });
}

export function applyUpdate() { waiting?.postMessage({ type: 'SKIP_WAITING' }); }

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); set({ installEvent: e }); });
window.addEventListener('appinstalled', () => set({ installEvent: null, installed: true }));

export const usePwa = () => {
  const s = useSyncExternalStore(subscribe, () => state);
  return {
    updateReady: s.updateReady,
    canInstall: !!s.installEvent,
    installed: s.installed,
    promptInstall: async () => { const e = state.installEvent; if (!e) return 'unavailable'; e.prompt(); const { outcome } = await e.userChoice; set({ installEvent: null }); return outcome; },
  };
};

export function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return online;
}
