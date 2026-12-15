import test from 'node:test';
import assert from 'node:assert/strict';
import { startFallbackSync } from '../../client/src/features/chat/fallbackSync.js';

test('degraded mode: polls only while the socket is down, online and visible; stops on cleanup', async () => {
  let connected = false, online = true, visible = true, calls = 0;
  const stop = startFallbackSync({ isConnected: () => connected, isOnline: () => online, isVisible: () => visible, refresh: () => { calls += 1; }, intervalMs: 20 });
  await new Promise((r) => setTimeout(r, 110));
  assert.ok(calls >= 3, `polled while disconnected (${calls})`);
  const during = calls;
  connected = true; await new Promise((r) => setTimeout(r, 80));
  assert.equal(calls, during, 'stops polling once the socket is up');
  connected = false; visible = false; await new Promise((r) => setTimeout(r, 80));
  assert.equal(calls, during, 'does not poll in a hidden tab');
  visible = true; online = false; await new Promise((r) => setTimeout(r, 80));
  assert.equal(calls, during, 'does not poll while offline');
  stop();
  online = true; await new Promise((r) => setTimeout(r, 80));
  assert.equal(calls, during, 'cleanup stops it for good');
});
