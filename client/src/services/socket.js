import { io } from 'socket.io-client';

let socket = null;

export const getSocket = () => socket;

// Production goes through the Vercel rewrite proxy, which cannot carry WebSocket upgrades, so the
// built app uses long-polling only. Dev (Vite proxy) keeps WebSocket. Set VITE_SOCKET_TRANSPORT=websocket
// at build time once the client talks to the API directly (e.g. api.yourdomain.com).
// `import.meta.env` is undefined under Node, where the tests drive this module.
const pollingOnly = !!import.meta.env?.PROD && import.meta.env?.VITE_SOCKET_TRANSPORT !== 'websocket';

// `target`/`extra` let tests connect to a real server from Node; the app calls connectSocket() with no arguments.
export function connectSocket(target, extra = {}) {
  if (socket) return socket;
  const transport = pollingOnly ? { transports: ['polling'], upgrade: false } : { transports: ['websocket', 'polling'] };
  const opts = { withCredentials: true, ...transport, ...extra };
  socket = target ? io(target, opts) : io(opts);
  return socket;
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
}

// Promise wrapper around Socket.IO acks. Never rejects: resolves { ok, data | error }.
export function emitAck(event, payload, timeoutMs = 8000) {
  return new Promise((resolve) => {
    if (!socket?.connected) return resolve({ ok: false, error: { code: 'OFFLINE', message: "You're offline. Reconnecting…" } });
    socket.timeout(timeoutMs).emit(event, payload, (err, res) =>
      resolve(err ? { ok: false, error: { code: 'TIMEOUT', message: 'No response from the server.' } } : res)
    );
    return undefined;
  });
}

// Fire-and-forget (typing indicators).
export const emitQuiet = (event, payload) => socket?.connected && socket.emit(event, payload, () => {});
