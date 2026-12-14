import { getStore } from '../../utils/localStore.js';

// Persistent send queue. Every message goes through here: it is written to local storage first, then sent over the
// socket (or HTTP when the socket is down but the network is up). It survives reloads and offline periods, keeps
// per-conversation order, retries with backoff, and relies on the server's clientId idempotency, so a retry after
// a lost acknowledgement can never create a duplicate.
const TRANSIENT = new Set(['OFFLINE', 'TIMEOUT', 'NETWORK', 'RATE_LIMITED', 'INTERNAL', 'STORAGE_UNAVAILABLE']);
const BACKOFF = [1000, 3000, 8000, 20000, 45000];
export const isTransient = (e) => !e || TRANSIENT.has(e.code) || e.status === 0 || e.status >= 500;

export class Outbox {
  constructor() { this.deps = null; this.running = false; this.timer = null; this.failures = 0; this.again = false; }

  // deps: { dispatch, actions:{messageReceived, sendFailed, sendQueued, pendingAdded}, userId, connected(), online(),
  //         ack(event,payload) -> {ok,data|error}, http(path,{method,body}) -> data (throws {code,status}), backoff? }
  start(deps) { this.stop(); this.deps = { backoff: BACKOFF, ...deps }; }
  stop() { clearTimeout(this.timer); this.timer = null; this.deps = null; this.failures = 0; }

  async enqueue(message, payload) {
    await getStore().put('outbox', message.clientId, { userId: this.deps.userId, message, payload, createdAt: Date.now() }).catch(() => {}); // best effort: still sent now
    return this.flush();
  }

  // Puts messages left over from a previous session back on screen, then tries to send them.
  async restore() {
    const { dispatch, actions, userId } = this.deps;
    const mine = (await getStore().all('outbox').catch(() => [])).filter((e) => e.userId === userId).sort((a, b) => a.createdAt - b.createdAt);
    for (const e of mine) dispatch(actions.pendingAdded({ ...e.message, status: 'sending', queued: true, fresh: false }));
    return this.flush();
  }

  async pending() { return (await getStore().all('outbox').catch(() => [])).filter((e) => e.userId === this.deps?.userId).sort((a, b) => a.createdAt - b.createdAt); }

  async flush() {
    if (!this.deps) return;
    if (this.running) { this.again = true; return; } // single flight; run once more afterwards so nothing enqueued meanwhile is missed
    this.running = true;
    try {
      do {
        this.again = false;
        for (const entry of await this.pending()) {
          const outcome = await this.sendOne(entry);
          if (outcome === 'retry') { // keep order: do not skip past a message that is waiting, and show the rest as waiting too
            const { dispatch, actions } = this.deps;
            for (const e of await this.pending()) dispatch(actions.sendQueued({ conversationId: e.message.conversationId, clientId: e.message.clientId }));
            this.schedule();
            return;
          }
        }
        this.failures = 0;
      } while (this.again && this.deps);
    } finally { this.running = false; }
  }

  async sendOne({ message, payload }) {
    const d = this.deps;
    const { conversationId, clientId } = message;
    const viaHttp = async () => {
      try { return { ok: true, data: await d.http(`/conversations/${conversationId}/messages`, { method: 'POST', body: { ...payload, conversationId: undefined } }) }; }
      catch (e) { return { ok: false, error: { code: e.code, status: e.status, message: e.message } }; }
    };
    let res;
    if (d.connected()) {
      res = await d.ack('message:send', payload);
      // A socket can report "connected" yet be stalled (typical of long-polling behind a proxy). If it doesn't answer,
      // fall back to HTTP right away; the server de-duplicates on clientId, so a double attempt is harmless.
      if (!res.ok && isTransient(res.error) && d.online()) res = await viaHttp();
    } else if (d.online()) res = await viaHttp();
    else res = { ok: false, error: { code: 'OFFLINE', message: "You're offline." } };

    if (res.ok) {
      await getStore().del('outbox', clientId).catch(() => {});
      d.dispatch(d.actions.messageReceived({ message: res.data.message }));
      return 'sent';
    }
    if (isTransient(res.error)) { d.dispatch(d.actions.sendQueued({ conversationId, clientId })); return 'retry'; }
    await getStore().del('outbox', clientId).catch(() => {}); // permanent: the server will never accept it, so stop retrying
    d.dispatch(d.actions.sendFailed({ conversationId, clientId, error: res.error.message }));
    return 'failed';
  }

  schedule() {
    clearTimeout(this.timer);
    const delay = this.deps.backoff[Math.min(this.failures, this.deps.backoff.length - 1)];
    this.failures += 1;
    this.timer = setTimeout(() => this.flush(), delay);
  }

  // Triggers: socket (re)connected, browser came back online, tab became visible.
  poke() { clearTimeout(this.timer); this.failures = 0; return this.flush(); }
}

export const outbox = new Outbox();
