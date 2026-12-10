// Holds the Socket.IO instance + in-memory presence. Presence is per-process; Phase 7 moves it to Redis
// (socket.io-redis adapter) for horizontal scaling.
let io = null;
const sockets = new Map(); // userId -> Set(socketId)

export const setIo = (instance) => { io = instance; };
export const getIo = () => io;

export const userRoom = (userId) => `user:${userId}`;
export const sessionRoom = (sessionId) => `session:${sessionId}`;

export function emitToUsers(userIds, event, payload) {
  if (!io) return;
  for (const id of new Set(userIds.map(String))) io.to(userRoom(id)).emit(event, payload);
}

export function disconnectSession(sessionId) {
  io?.in(sessionRoom(sessionId.toString())).disconnectSockets(true);
}

export function trackConnect(userId, socketId) {
  const key = userId.toString();
  if (!sockets.has(key)) sockets.set(key, new Set());
  sockets.get(key).add(socketId);
  return sockets.get(key).size === 1; // true when this is the user's first connection
}

export function trackDisconnect(userId, socketId) {
  const key = userId.toString();
  const set = sockets.get(key);
  if (!set) return false;
  set.delete(socketId);
  if (set.size === 0) { sockets.delete(key); return true; } // last connection gone
  return false;
}

export const isOnline = (userId) => sockets.has(userId.toString());
