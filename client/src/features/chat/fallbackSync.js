// Degraded mode: when the live socket cannot connect (blocked proxy, server issue) but the network is up, poll for
// new data so the app stays usable instead of silently going stale. Stops the moment the socket connects.
export function startFallbackSync({ isConnected, isOnline, isVisible, refresh, intervalMs = 5000 }) {
  const t = setInterval(() => { if (!isConnected() && isOnline() && isVisible()) refresh(); }, intervalMs);
  return () => clearInterval(t);
}
