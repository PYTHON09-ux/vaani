import { api } from './api.js';

// Browser side of Web Push: capability detection, permission flow, (un)subscribe, and re-sync.
const b64ToBytes = (b64) => { const pad = '='.repeat((4 - (b64.length % 4)) % 4); const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, (c) => c.charCodeAt(0)); };

export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// 'unsupported' | 'needs-install' (iOS Safari only allows push from an installed app) | 'denied' | 'default' | 'granted'
export function pushState() {
  if (!('serviceWorker' in navigator) || !('Notification' in window)) return isIOS() && !isStandalone() ? 'needs-install' : 'unsupported';
  if (!('PushManager' in window)) return isIOS() && !isStandalone() ? 'needs-install' : 'unsupported';
  return Notification.permission; // default | granted | denied
}

async function registration() {
  const reg = await navigator.serviceWorker.getRegistration('/');
  return reg ?? (await navigator.serviceWorker.ready);
}

export async function currentSubscription() {
  if (pushState() === 'unsupported' || pushState() === 'needs-install') return null;
  return (await registration()).pushManager.getSubscription();
}

// Must be called from a user gesture (a click) so the browser will show the permission prompt.
export async function enablePush() {
  const state = pushState();
  if (state === 'unsupported' || state === 'needs-install') throw new Error('This browser cannot receive push notifications.');
  const { pushAvailable, vapidPublicKey } = await api('/notifications/config');
  if (!pushAvailable || !vapidPublicKey) throw new Error('Notifications are not enabled on this server yet.');
  const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications are blocked. Allow them in your browser or site settings, then try again.');
  const reg = await registration();
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(vapidPublicKey) }));
  await api('/notifications/subscriptions', { method: 'POST', body: sub.toJSON() });
  return sub;
}

export async function disablePush() {
  const sub = await currentSubscription();
  if (!sub) return;
  await api('/notifications/subscriptions', { method: 'DELETE', body: { endpoint: sub.endpoint } }).catch(() => {});
  await sub.unsubscribe().catch(() => {});
}

// Local-only: used on sign-out (the server already removed this session's subscriptions).
export async function unsubscribeLocal() {
  try { await (await currentSubscription())?.unsubscribe(); } catch { /* nothing to do */ }
}

// If the browser already holds a subscription, make sure the server knows about it (it may have been pruned).
export async function resyncPush() {
  try {
    if (pushState() !== 'granted') return;
    const sub = await currentSubscription();
    if (sub) await api('/notifications/subscriptions', { method: 'POST', body: sub.toJSON() });
  } catch { /* best effort */ }
}
