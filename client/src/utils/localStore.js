// Tiny key-value layer for data that must survive reloads and offline periods: composer drafts and the
// unsent-message queue. IndexedDB in browsers; an in-memory fallback elsewhere (private modes, tests).
// PRIVACY: this holds message text the user has typed but not yet sent. It is wiped on sign-out
// (clearLocalData) and is never used to cache received messages.
const DB = 'vaani-local';
const STORES = ['drafts', 'outbox'];

export function createMemoryStore() {
  const data = Object.fromEntries(STORES.map((s) => [s, new Map()]));
  return {
    name: 'memory',
    async get(s, k) { return data[s].get(k); },
    async put(s, k, v) { data[s].set(k, structuredClone(v)); },
    async del(s, k) { data[s].delete(k); },
    async all(s) { return [...data[s].values()].map((v) => structuredClone(v)); },
    async clear() { STORES.forEach((s) => data[s].clear()); },
  };
}

export function createIdbStore(factory = globalThis.indexedDB) {
  let dbp;
  const open = () => (dbp ??= new Promise((resolve, reject) => {
    const req = factory.open(DB, 1);
    req.onupgradeneeded = () => STORES.forEach((s) => req.result.createObjectStore(s));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbp = null; reject(req.error); };
  }));
  const run = async (stores, mode, fn) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      let out;
      Promise.resolve(fn(tx)).then((v) => { out = v; }).catch(reject);
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };
  const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return {
    name: 'indexeddb',
    get: (s, k) => run([s], 'readonly', (tx) => req(tx.objectStore(s).get(k))),
    put: (s, k, v) => run([s], 'readwrite', (tx) => req(tx.objectStore(s).put(v, k))),
    del: (s, k) => run([s], 'readwrite', (tx) => req(tx.objectStore(s).delete(k))),
    all: (s) => run([s], 'readonly', (tx) => req(tx.objectStore(s).getAll())),
    clear: () => run(STORES, 'readwrite', (tx) => Promise.all(STORES.map((s) => req(tx.objectStore(s).clear())))),
  };
}

let store = null;
export const getStore = () => (store ??= globalThis.indexedDB ? createIdbStore() : createMemoryStore());
export const setStore = (s) => { store = s; };
export const clearLocalData = () => getStore().clear().catch(() => {});
