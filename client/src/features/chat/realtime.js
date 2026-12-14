import { connectSocket, disconnectSocket } from '../../services/socket.js';
import { bootstrap } from '../auth/authSlice.js';
import * as chat from './chatSlice.js';
import { callManager } from '../calls/callManager.js';
import { outbox } from './outbox.js';
import { startFallbackSync } from './fallbackSync.js';
import { api } from '../../services/api.js';
import { emitAck } from '../../services/socket.js';

const TYPING_TTL = 4000;

// Connects the socket for the signed-in user and maps every server event to a store action.
export function startRealtime(store, userId, connectArgs = []) {
  const { dispatch, getState } = store;
  dispatch(chat.setMe(userId));
  const socket = connectSocket(...connectArgs);
  const timers = new Map();
  outbox.start({
    dispatch, userId, actions: { messageReceived: chat.messageReceived, sendFailed: chat.sendFailed, sendQueued: chat.sendQueued, pendingAdded: chat.pendingAdded },
    connected: () => socket.connected, online: () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false), ack: emitAck, http: api,
  });
  const poke = () => outbox.poke();
  const win = typeof window !== 'undefined' ? window : null; // absent when this code is exercised under Node
  const doc = typeof document !== 'undefined' ? document : null;
  win?.addEventListener('online', poke);
  doc?.addEventListener('visibilitychange', poke);
  outbox.restore(); // messages typed in an earlier session that never got sent
  let firstConnect = true;

  const refresh = () => {
    dispatch(chat.loadConversations());
    const active = getState().chat.activeId;
    if (active) { dispatch(chat.loadHistory({ conversationId: active })); dispatch(chat.loadPins(active)); }
  };

  socket.on('connect', () => {
    dispatch(chat.setConnected(true));
    outbox.poke();
    if (firstConnect) firstConnect = false; else refresh(); // catch up on anything missed while offline
  });
  socket.on('disconnect', (reason) => {
    dispatch(chat.setConnected(false));
    if (reason === 'io server disconnect') dispatch(bootstrap()); // session revoked: re-check auth, which routes to login
  });
  socket.on('connect_error', (err) => {
    dispatch(chat.setConnectionError(err.message || 'connection failed')); // surfaced in the UI and in Settings → Connection check
    if (['UNAUTHENTICATED', 'AUTH_ERROR'].includes(err.message)) dispatch(bootstrap());
  });
  // If the socket can't connect, keep the app usable by polling for new data until it does.
  const stopFallback = startFallbackSync({
    isConnected: () => socket.connected, isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
    isVisible: () => (typeof document === 'undefined' ? true : document.visibilityState === 'visible'), refresh,
  });

  socket.on('message:new', ({ message }) => {
    const s = getState().chat;
    if (!s.conversations[message.conversationId]) dispatch(chat.loadDetails(message.conversationId)); // brand-new conversation or group
    dispatch(chat.messageReceived({ message }));
    dispatch(chat.typingSet({ conversationId: message.conversationId, userId: message.senderId, until: 0 }));
  });
  socket.on('message:edit', (p) => dispatch(chat.messageEdited(p)));
  socket.on('message:delete', (p) => dispatch(chat.messageDeleted(p)));
  socket.on('message:expired', (p) => dispatch(chat.messageExpired(p)));
  socket.on('message:react', (p) => dispatch(chat.reactionsUpdated(p)));
  socket.on('message:delivered', (p) => dispatch(chat.statusesUpdated(p)));
  socket.on('message:read', (p) => dispatch(chat.readReceipt(p)));
  socket.on('message:pin', (p) => { dispatch(chat.pinChanged(p)); dispatch(chat.loadPins(p.conversationId)); });
  socket.on('presence:update', (p) => dispatch(chat.presenceUpdated(p)));
  socket.on('conversation:changed', ({ conversationId }) => {
    dispatch(chat.loadDetails(conversationId));
    if (getState().chat.pins[conversationId]) dispatch(chat.loadPins(conversationId));
  });
  socket.on('conversation:removed', ({ conversationId }) => dispatch(chat.conversationRemoved(conversationId)));

  callManager.attach(socket, userId); // 1:1 voice/video calls share this socket for signaling

  const typing = (on) => ({ conversationId, userId }) => {
    const key = `${conversationId}:${userId}`;
    clearTimeout(timers.get(key));
    dispatch(chat.typingSet({ conversationId, userId, until: on ? Date.now() + TYPING_TTL : 0 }));
    if (on) timers.set(key, setTimeout(() => dispatch(chat.typingSet({ conversationId, userId, until: 0 })), TYPING_TTL));
  };
  socket.on('typing:start', typing(true));
  socket.on('typing:stop', typing(false));

  return () => { stopFallback(); win?.removeEventListener('online', poke); doc?.removeEventListener('visibilitychange', poke); outbox.stop(); timers.forEach(clearTimeout); callManager.detach(); disconnectSocket(); dispatch(chat.reset()); };
}
