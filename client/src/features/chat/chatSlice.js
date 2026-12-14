import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { api, toPlainError } from '../../services/api.js';
import { emitAck } from '../../services/socket.js';
import { newClientId } from '../../utils/format.js';
import { previewOf } from '../../utils/preview.js';
import { outbox } from './outbox.js';

export const loadConversations = createAsyncThunk('chat/loadConversations', async () => (await api('/conversations')).conversations);
export const loadDetails = createAsyncThunk('chat/loadDetails', async (id) => ({ id, ...(await api(`/conversations/${id}`)) }));
export const loadPins = createAsyncThunk('chat/loadPins', async (id) => ({ id, messages: (await api(`/conversations/${id}/pins`)).messages }));

export const openDirect = createAsyncThunk('chat/openDirect', async (userId, { rejectWithValue }) => {
  try { return (await api('/conversations', { method: 'POST', body: { userId } })).conversation; } catch (e) { return rejectWithValue(toPlainError(e)); }
});

export const loadHistory = createAsyncThunk('chat/loadHistory', async ({ conversationId, before }, { rejectWithValue }) => {
  try {
    const q = new URLSearchParams({ limit: '30', ...(before ? { before } : {}) });
    return { conversationId, prepend: !!before, ...(await api(`/conversations/${conversationId}/messages?${q}`)) };
  } catch (e) { return rejectWithValue({ conversationId, ...toPlainError(e) }); }
});

const payloadOf = (p) => ({ conversationId: p.conversationId, clientId: p.clientId, text: p.text || '', replyToId: p.replyToId ?? null, attachmentIds: p.attachmentIds ?? [], stickerId: p.stickerId ?? null });

// attachments: already-uploaded attachment records. sticker: { id, label, emoji }.
// The message is shown immediately, written to the persistent outbox, then sent (see outbox.js).
export const sendMessage = createAsyncThunk('chat/send', async ({ conversationId, text = '', replyTo, attachments = [], sticker }, { dispatch, getState }) => {
  const me = getState().auth.user;
  const clientId = newClientId();
  const type = sticker ? 'sticker' : attachments.length ? 'media' : 'text';
  const message = {
    id: `tmp_${clientId}`, clientId, conversationId, senderId: me.id, type, text, deleted: false, status: 'sending', createdAt: new Date().toISOString(),
    editedAt: null, expiresAt: null, pinnedAt: null, reactions: [], attachments, sticker: sticker ?? null, system: null, fresh: true,
    replyTo: replyTo ? { id: replyTo.id, senderId: replyTo.senderId, text: replyTo.text, deleted: false } : null,
  };
  dispatch(pendingAdded(message));
  await outbox.enqueue(message, payloadOf({ conversationId, clientId, text, replyToId: replyTo?.id, attachmentIds: attachments.map((a) => a.id), stickerId: sticker?.id }));
});

// Retrying a failed message reuses its clientId, so the server de-duplicates if the first attempt actually landed.
export const retrySend = createAsyncThunk('chat/retry', async ({ conversationId, clientId }, { dispatch, getState }) => {
  const m = getState().chat.messages[conversationId]?.items.find((x) => x.clientId === clientId);
  if (!m) return;
  dispatch(sendRetrying({ conversationId, clientId }));
  await outbox.enqueue(m, payloadOf({ conversationId, clientId, text: m.text, replyToId: m.replyTo?.id, attachmentIds: m.attachments.map((a) => a.id), stickerId: m.sticker?.id }));
});

const act = (event) => createAsyncThunk(`chat/${event}`, async (payload) => {
  const res = await emitAck(event, payload);
  if (!res.ok) throw new Error(res.error.message);
  return res.data;
});
export const editMessage = act('message:edit');
export const deleteMessage = act('message:delete');
export const reactMessage = act('message:react');
export const pinMessage = act('message:pin');

const slotOf = (s, id) => (s.messages[id] ??= { items: [], hasMore: false, loaded: false, loading: false, error: null });
const bump = (s, id) => { s.order = [id, ...s.order.filter((x) => x !== id)]; };
const RANK = { sending: 0, sent: 1, delivered: 2, read: 3 };
const lastOf = (m, senderName) => ({ id: m.id, senderId: m.senderId, senderName: senderName ?? null, kind: m.type, text: previewOf(m), deleted: !!m.deleted, at: m.createdAt });

const slice = createSlice({
  name: 'chat',
  initialState: { conversations: {}, order: [], messages: {}, typing: {}, members: {}, pins: {}, listLoaded: false, listError: null, connected: false, connectionError: null, activeId: null, meId: null },
  reducers: {
    setMe: (s, a) => { s.meId = a.payload; },
    setActive: (s, a) => { s.activeId = a.payload; },
    setConnected: (s, a) => { s.connected = a.payload; if (a.payload) s.connectionError = null; },
    setConnectionError: (s, a) => { s.connectionError = a.payload; },
    reset: () => slice.getInitialState(),

    pendingAdded: (s, a) => {
      const m = a.payload;
      slotOf(s, m.conversationId).items.push(m);
      const c = s.conversations[m.conversationId];
      if (c) { c.lastMessage = lastOf(m); c.lastMessageAt = m.createdAt; bump(s, c.id); }
    },
    sendFailed: (s, a) => {
      const m = s.messages[a.payload.conversationId]?.items.find((x) => x.clientId === a.payload.clientId && x.id.startsWith('tmp_'));
      if (m) { m.status = 'failed'; m.error = a.payload.error; }
    },
    sendRetrying: (s, a) => {
      const m = s.messages[a.payload.conversationId]?.items.find((x) => x.clientId === a.payload.clientId);
      if (m) { m.status = 'sending'; m.error = null; m.queued = false; }
    },
    // Waiting for a connection: still 'sending' to the user, but flagged so the UI can say so.
    sendQueued: (s, a) => {
      const m = s.messages[a.payload.conversationId]?.items.find((x) => x.clientId === a.payload.clientId && x.id.startsWith('tmp_'));
      if (m) m.queued = true;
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
      const sender = s.members[c.id]?.find((x) => x.id === m.senderId)?.displayName;
      c.lastMessage = lastOf(m, sender);
      c.lastMessageAt = m.createdAt;
      if (!already && m.type !== 'system' && m.senderId !== s.meId) c.unreadCount += 1; // system notices never count as unread
      bump(s, c.id);
    },
    messageEdited: (s, a) => {
      const m = a.payload.message;
      const slot = s.messages[m.conversationId];
      const i = slot?.items.findIndex((x) => x.id === m.id) ?? -1;
      if (i >= 0) slot.items[i] = { ...slot.items[i], ...m, fresh: false };
      const c = s.conversations[m.conversationId];
      if (c?.lastMessage?.id === m.id) c.lastMessage.text = previewOf(m);
    },
    messageDeleted: (s, a) => {
      const { conversationId, messageId } = a.payload;
      const m = s.messages[conversationId]?.items.find((x) => x.id === messageId);
      if (m) { m.deleted = true; m.text = null; m.reactions = []; m.attachments = []; m.pinnedAt = null; }
      s.messages[conversationId]?.items.forEach((x) => { if (x.replyTo?.id === messageId) x.replyTo = { ...x.replyTo, deleted: true, text: null }; });
      const c = s.conversations[conversationId];
      if (c?.lastMessage?.id === messageId) { c.lastMessage.deleted = true; c.lastMessage.text = null; }
      if (s.pins[conversationId]) s.pins[conversationId] = s.pins[conversationId].filter((x) => x.id !== messageId);
    },
    messageExpired: (s, a) => {
      const { conversationId, messageIds } = a.payload;
      const gone = new Set(messageIds);
      const slot = s.messages[conversationId];
      if (slot) slot.items = slot.items.filter((m) => !gone.has(m.id));
      if (s.pins[conversationId]) s.pins[conversationId] = s.pins[conversationId].filter((x) => !gone.has(x.id));
    },
    reactionsUpdated: (s, a) => {
      const m = s.messages[a.payload.conversationId]?.items.find((x) => x.id === a.payload.messageId);
      if (m) m.reactions = a.payload.reactions;
    },
    // Server computes status (it knows every recipient); the client only ever moves it forward.
    statusesUpdated: (s, a) => {
      const map = new Map(a.payload.statuses.map((x) => [x.id, x.status]));
      s.messages[a.payload.conversationId]?.items.forEach((m) => {
        const next = map.get(m.id);
        if (next && RANK[next] > (RANK[m.status] ?? 0)) m.status = next;
      });
    },
    readReceipt: (s, a) => {
      const { conversationId, readerId, unreadCount } = a.payload;
      if (readerId === s.meId && s.conversations[conversationId]) s.conversations[conversationId].unreadCount = unreadCount;
      slice.caseReducers.statusesUpdated(s, { payload: { conversationId, statuses: a.payload.statuses } });
    },
    pinChanged: (s, a) => {
      const { conversationId, messageId, pinnedAt } = a.payload;
      const m = s.messages[conversationId]?.items.find((x) => x.id === messageId);
      if (m) m.pinnedAt = pinnedAt;
    },
    typingSet: (s, a) => {
      const { conversationId, userId, until } = a.payload;
      s.typing[conversationId] = { ...(s.typing[conversationId] ?? {}), [userId]: until };
    },
    presenceUpdated: (s, a) => {
      for (const c of Object.values(s.conversations)) {
        if (c.peer?.id === a.payload.userId) { c.peer.online = a.payload.online; c.peer.lastSeenAt = a.payload.lastSeenAt ?? c.peer.lastSeenAt; }
      }
    },
    conversationRemoved: (s, a) => {
      const id = a.payload;
      delete s.conversations[id]; delete s.messages[id]; delete s.members[id]; delete s.pins[id];
      s.order = s.order.filter((x) => x !== id);
    },
  },
  extraReducers: (b) => {
    b.addCase(loadConversations.fulfilled, (s, a) => {
      s.conversations = Object.fromEntries(a.payload.map((c) => [c.id, c]));
      s.order = a.payload.map((c) => c.id);
      s.listLoaded = true; s.listError = null;
    })
      .addCase(loadConversations.rejected, (s, a) => { s.listLoaded = true; s.listError = a.error.message; })
      .addCase(loadDetails.fulfilled, (s, a) => {
        const { id, conversation, members } = a.payload;
        s.conversations[id] = conversation;
        if (!s.order.includes(id)) s.order.unshift(id);
        if (conversation.type === 'group') s.members[id] = members;
      })
      .addCase(loadPins.fulfilled, (s, a) => { s.pins[a.payload.id] = a.payload.messages; })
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
        if (prepend) slot.items = [...messages.filter((m) => !known.has(m.id)), ...slot.items];
        else { // reconnect/initial: server rows win; keep unsent local messages
          const pending = slot.items.filter((m) => m.id.startsWith('tmp_') && !messages.some((x) => x.clientId === m.clientId));
          slot.items = [...messages, ...pending];
        }
        slot.hasMore = hasMore; slot.loaded = true; slot.loading = false; slot.error = null;
      })
      .addCase(loadHistory.rejected, (s, a) => {
        const slot = slotOf(s, a.payload?.conversationId ?? a.meta.arg.conversationId);
        slot.loading = false; slot.error = a.payload?.message || 'Could not load messages.';
      });
  },
});

export const { setMe, setActive, setConnected, setConnectionError, reset, pendingAdded, sendFailed, sendRetrying, sendQueued, messageReceived, messageEdited, messageDeleted, messageExpired, reactionsUpdated, statusesUpdated, readReceipt, pinChanged, typingSet, presenceUpdated, conversationRemoved } = slice.actions;
export default slice.reducer;
