import { io } from 'socket.io-client';

let socket = null;

export const getSocket = () => socket;

export function connectSocket() {
  if (socket) return socket;
  // Same-origin (Vite proxy in dev). Auth is the HttpOnly session cookie; nothing is sent from JS.
  socket = io({ withCredentials: true, transports: ['websocket', 'polling'] });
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
