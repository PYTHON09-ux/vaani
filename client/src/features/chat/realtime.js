import { connectSocket, disconnectSocket } from '../../services/socket.js';
import { bootstrap } from '../auth/authSlice.js';
import * as chat from './chatSlice.js';

const TYPING_TTL = 4000;

// Connects the socket for the signed-in user and maps every server event to a store action.
export function startRealtime(store, userId) {
  const { dispatch, getState } = store;
  dispatch(chat.setMe(userId));
  const socket = connectSocket();
  const timers = new Map();
  let firstConnect = true;

  const refresh = () => {
    dispatch(chat.loadConversations());
    const active = getState().chat.activeId;
    if (active) dispatch(chat.loadHistory({ conversationId: active }));
  };

  socket.on('connect', () => {
    dispatch(chat.setConnected(true));
    if (firstConnect) firstConnect = false; else refresh(); // catch up on anything missed while offline
  });
  socket.on('disconnect', (reason) => {
    dispatch(chat.setConnected(false));
    // Server closed us (session revoked/logged out elsewhere): re-check auth, which routes to login.
    if (reason === 'io server disconnect') dispatch(bootstrap());
  });
  socket.on('connect_error', (err) => { if (['UNAUTHENTICATED', 'AUTH_ERROR'].includes(err.message)) dispatch(bootstrap()); });

  socket.on('message:new', ({ message }) => {
    if (!getState().chat.conversations[message.conversationId]) dispatch(chat.loadConversations()); // brand-new conversation
    dispatch(chat.messageReceived({ message }));
    dispatch(chat.typingSet({ conversationId: message.conversationId, until: 0 }));
  });
  socket.on('message:edit', (p) => dispatch(chat.messageEdited(p)));
  socket.on('message:delete', (p) => dispatch(chat.messageDeleted(p)));
  socket.on('message:react', (p) => dispatch(chat.reactionsUpdated(p)));
  socket.on('message:delivered', (p) => dispatch(chat.delivered(p)));
  socket.on('message:read', (p) => dispatch(chat.readReceipt(p)));
  socket.on('presence:update', (p) => dispatch(chat.presenceUpdated(p)));

  const typing = (on) => ({ conversationId }) => {
    clearTimeout(timers.get(conversationId));
    dispatch(chat.typingSet({ conversationId, until: on ? Date.now() + TYPING_TTL : 0 }));
    if (on) timers.set(conversationId, setTimeout(() => dispatch(chat.typingSet({ conversationId, until: 0 })), TYPING_TTL));
  };
  socket.on('typing:start', typing(true));
  socket.on('typing:stop', typing(false));

  return () => {
    timers.forEach(clearTimeout);
    disconnectSocket();
    dispatch(chat.reset());
  };
}
