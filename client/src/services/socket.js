import { io } from 'socket.io-client';
import { api } from './api.js';

let socket = null;

export const getSocket = () => socket;

// Two ways to reach the live-updates server:
//  1) Through the frontend proxy (default). Vercel rewrites cannot carry WebSocket upgrades, so the production build
//     uses long-polling only. Dev (Vite proxy) uses WebSocket.
//  2) DIRECT (set VITE_SOCKET_URL at build time, e.g. https://your-api.up.railway.app): the browser connects straight to
//     the API with real WebSockets. Cookies are first-party to the frontend domain and are not sent there, so it
//     authenticates with a short-lived single-use ticket fetched through the normal API (see services/socketTicket.js).
// `import.meta.env` is undefined under Node, where the tests drive this module.
const DIRECT_URL = (import.meta.env?.VITE_SOCKET_URL || '').replace(/\/+$/, '');
const pollingOnly = !!import.meta.env?.PROD && import.meta.env?.VITE_SOCKET_TRANSPORT !== 'websocket';

export const socketMode = () => (DIRECT_URL ? 'direct' : pollingOnly ? 'proxy (long-polling)' : 'proxy');
export const directSocketUrl = () => DIRECT_URL;

// `target`/`extra` let tests connect to a real server from Node; the app calls connectSocket() with no arguments.
export function connectSocket(target, extra = {}) {
  if (socket) return socket;
  if (!target && DIRECT_URL) {
    socket = io(DIRECT_URL, {
      transports: ['websocket', 'polling'], withCredentials: false,
      // Called on every (re)connection attempt, so each attempt gets a fresh single-use ticket.
      auth: (cb) => { api('/auth/socket-ticket', { method: 'POST' }).then((d) => cb({ ticket: d.ticket })).catch(() => cb({})); },
      ...extra,
    });
    return socket;
  }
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
