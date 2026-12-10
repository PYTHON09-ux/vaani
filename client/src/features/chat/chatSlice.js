import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { api, toPlainError } from '../../services/api.js';
import { emitAck } from '../../services/socket.js';
import { newClientId } from '../../utils/format.js';

export const loadConversations = createAsyncThunk('chat/loadConversations', async () => (await api('/conversations')).conversations);

export const openDirect = createAsyncThunk('chat/openDirect', async (userId, { rejectWithValue }) => {
  try { return (await api('/conversations', { method: 'POST', body: { userId } })).conversation; } catch (e) { return rejectWithValue(toPlainError(e)); }
});

export const loadHistory = createAsyncThunk('chat/loadHistory', async ({ conversationId, before }, { rejectWithValue }) => {
  try {
    const q = new URLSearchParams({ limit: '30', ...(before ? { before } : {}) });
    const d = await api(`/conversations/${conversationId}/messages?${q}`);
    return { conversationId, prepend: !!before, ...d };
  } catch (e) { return rejectWithValue({ conversationId, ...toPlainError(e) }); }
});

async function deliver(dispatch, { conversationId, clientId, text, replyToId }) {
  const res = await emitAck('message:send', { conversationId, clientId, text, replyToId: replyToId ?? null });
  if (res.ok) dispatch(messageReceived({ message: res.data.message }));
  else dispatch(sendFailed({ conversationId, clientId, error: res.error.message }));
}

export const sendMessage = createAsyncThunk('chat/send', async ({ conversationId, text, replyTo }, { dispatch, getState }) => {
  const me = getState().auth.user;
  const clientId = newClientId();
  dispatch(pendingAdded({
    id: `tmp_${clientId}`, clientId, conversationId, senderId: me.id, text, deleted: false, status: 'sending', createdAt: new Date().toISOString(),
    editedAt: null, reactions: [], fresh: true,
    replyTo: replyTo ? { id: replyTo.id, senderId: replyTo.senderId, text: replyTo.text, deleted: false } : null,
  }));
  await deliver(dispatch, { conversationId, clientId, text, replyToId: replyTo?.id });
});

// Retrying reuses the same clientId, so the server de-duplicates if the first attempt actually landed.
export const retrySend = createAsyncThunk('chat/retry', async ({ conversationId, clientId }, { dispatch, getState }) => {
  const m = getState().chat.messages[conversationId]?.items.find((x) => x.clientId === clientId);
  if (!m) return;
  dispatch(sendRetrying({ conversationId, clientId }));
  await deliver(dispatch, { conversationId, clientId, text: m.text, replyToId: m.replyTo?.id });
});

const act = (event) => createAsyncThunk(`chat/${event}`, async (payload, { dispatch }) => {
  const res = await emitAck(event, payload);
  if (!res.ok) throw new Error(res.error.message);
  return res.data;
});
export const editMessage = act('message:edit');
export const deleteMessage = act('message:delete');
export const reactMessage = act('message:react');

const slotOf = (s, id) => (s.messages[id] ??= { items: [], hasMore: false, loaded: false, loading: false, error: null });
const bump = (s, id) => { s.order = [id, ...s.order.filter((x) => x !== id)]; };

const slice = createSlice({
  name: 'chat',
  initialState: { conversations: {}, order: [], messages: {}, typing: {}, listLoaded: false, listError: null, connected: false, activeId: null, meId: null },
  reducers: {
    setMe: (s, a) => { s.meId = a.payload; },
    setActive: (s, a) => { s.activeId = a.payload; },
    setConnected: (s, a) => { s.connected = a.payload; },
    reset: () => slice.getInitialState(),

    pendingAdded: (s, a) => {
      const m = a.payload;
      slotOf(s, m.conversationId).items.push(m);
      const c = s.conversations[m.conversationId];
      if (c) { c.lastMessage = { id: m.id, senderId: m.senderId, text: m.text, deleted: false, at: m.createdAt }; c.lastMessageAt = m.createdAt; bump(s, c.id); }
    },
    sendFailed: (s, a) => {
      const m = s.messages[a.payload.conversationId]?.items.find((x) => x.clientId === a.payload.clientId && x.id.startsWith('tmp_'));
      if (m) { m.status = 'failed'; m.error = a.payload.error; }
    },
    sendRetrying: (s, a) => {
      const m = s.messages[a.payload.conversationId]?.items.find((x) => x.clientId === a.payload.clientId);
      if (m) { m.status = 'sending'; m.error = null; }
    },

    // Used for socket pushes AND send acks; upsert by id or clientId so duplicates collapse.
    messageReceived: (s, a) => {
      const m = a.payload.message;
      const slot = s.messages[m.conversationId];
      const c = s.conversations[m.conversationId];
      let already = c?.lastMessage?.id === m.id;
      if (slot) {
        const i = slot.items.findIndex((x) => x.id === m.id || x.clientId === m.clientId);
        if (i >= 0) { already = true; slot.items[i] = { ...m, fresh: false }; } else slot.items.push({ ...m, fresh: m.senderId !== s.meId });
      }
      if (!c) return;
      c.lastMessage = { id: m.id, senderId: m.senderId, text: m.text, deleted: m.deleted, at: m.createdAt };
      c.lastMessageAt = m.createdAt;
      if (!already && m.senderId !== s.meId) c.unreadCount += 1;
      bump(s, c.id);
    },
    messageEdited: (s, a) => {
      const m = a.payload.message;
      const slot = s.messages[m.conversationId];
      const i = slot?.items.findIndex((x) => x.id === m.id) ?? -1;
      if (i >= 0) slot.items[i] = { ...slot.items[i], ...m, fresh: false };
      const c = s.conversations[m.conversationId];
      if (c?.lastMessage?.id === m.id) c.lastMessage.text = m.text;
    },
    messageDeleted: (s, a) => {
      const { conversationId, messageId } = a.payload;
      const m = s.messages[conversationId]?.items.find((x) => x.id === messageId);
      if (m) { m.deleted = true; m.text = null; m.reactions = []; }
      s.messages[conversationId]?.items.forEach((x) => { if (x.replyTo?.id === messageId) x.replyTo = { ...x.replyTo, deleted: true, text: null }; });
      const c = s.conversations[conversationId];
      if (c?.lastMessage?.id === messageId) { c.lastMessage.deleted = true; c.lastMessage.text = null; }
    },
    reactionsUpdated: (s, a) => {
      const m = s.messages[a.payload.conversationId]?.items.find((x) => x.id === a.payload.messageId);
      if (m) m.reactions = a.payload.reactions;
    },
    delivered: (s, a) => {
      const ids = new Set(a.payload.messageIds);
      s.messages[a.payload.conversationId]?.items.forEach((m) => { if (ids.has(m.id) && m.status === 'sent') m.status = 'delivered'; });
    },
    readReceipt: (s, a) => {
      const { conversationId, readerId, upToMessageId, unreadCount } = a.payload;
      if (readerId === s.meId) { if (s.conversations[conversationId]) s.conversations[conversationId].unreadCount = unreadCount; return; }
      s.messages[conversationId]?.items.forEach((m) => {
        if (m.senderId === s.meId && !m.id.startsWith('tmp_') && m.id <= upToMessageId) m.status = 'read';
      });
    },
    typingSet: (s, a) => { s.typing[a.payload.conversationId] = a.payload.until; },
    presenceUpdated: (s, a) => {
      for (const c of Object.values(s.conversations)) {
        if (c.peer.id === a.payload.userId) { c.peer.online = a.payload.online; c.peer.lastSeenAt = a.payload.lastSeenAt ?? c.peer.lastSeenAt; }
      }
    },
  },
  extraReducers: (b) => {
    b.addCase(loadConversations.fulfilled, (s, a) => {
      s.conversations = Object.fromEntries(a.payload.map((c) => [c.id, c]));
      s.order = a.payload.map((c) => c.id);
      s.listLoaded = true; s.listError = null;
    })
      .addCase(loadConversations.rejected, (s, a) => { s.listLoaded = true; s.listError = a.error.message; })
      .addCase(openDirect.fulfilled, (s, a) => {
        const c = a.payload;
        s.conversations[c.id] = { ...s.conversations[c.id], ...c };
        if (!s.order.includes(c.id)) s.order.unshift(c.id);
      })
      .addCase(loadHistory.pending, (s, a) => { slotOf(s, a.meta.arg.conversationId).loading = true; })
      .addCase(loadHistory.fulfilled, (s, a) => {
        const { conversationId, messages, hasMore, prepend } = a.payload;
        const slot = slotOf(s, conversationId);
        const known = new Set(slot.items.map((m) => m.id));
        const fresh = messages.filter((m) => !known.has(m.id));
        if (prepend) slot.items = [...fresh, ...slot.items];
        else {
          // Reconnect/initial load: server rows win; keep unsent local messages.
          const pending = slot.items.filter((m) => m.id.startsWith('tmp_') && !messages.some((x) => x.clientId === m.clientId));
          slot.items = [...messages, ...pending];
        }
        slot.hasMore = hasMore;
        slot.loaded = true; slot.loading = false; slot.error = null;
      })
      .addCase(loadHistory.rejected, (s, a) => {
        const slot = slotOf(s, a.payload?.conversationId ?? a.meta.arg.conversationId);
        slot.loading = false; slot.error = a.payload?.message || 'Could not load messages.';
      });
  },
});

export const { setMe, setActive, setConnected, reset, pendingAdded, sendFailed, sendRetrying, messageReceived, messageEdited, messageDeleted, reactionsUpdated, delivered, readReceipt, typingSet, presenceUpdated } = slice.actions;
export default slice.reducer;
