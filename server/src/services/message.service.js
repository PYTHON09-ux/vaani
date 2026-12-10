import { Conversation } from '../models/Conversation.js';
import { ConversationMember } from '../models/ConversationMember.js';
import { Message } from '../models/Message.js';
import { MessageReaction } from '../models/MessageReaction.js';
import { ApiError } from '../utils/ApiError.js';
import { requireMembership } from './conversation.service.js';
import { emitToUsers, isOnline } from './realtime.js';

export const EDIT_WINDOW_MS = 15 * 60_000;
const preview = (t) => (t.length > 120 ? `${t.slice(0, 117)}…` : t);

const statusOf = (m) => (m.readAt ? 'read' : m.deliveredAt ? 'delivered' : 'sent');

export function serialize(m, { reply = null, reactions = [] } = {}) {
  const deleted = !!m.deletedAt;
  return {
    id: m._id.toString(),
    conversationId: m.conversationId.toString(),
    senderId: m.senderId.toString(),
    clientId: m.clientId,
    type: m.type,
    text: deleted ? null : m.text,
    deleted,
    editedAt: m.editedAt,
    createdAt: m.createdAt,
    status: statusOf(m),
    deliveredAt: m.deliveredAt,
    readAt: m.readAt,
    replyTo: reply
      ? { id: reply._id.toString(), senderId: reply.senderId.toString(), text: reply.deletedAt ? null : preview(reply.text), deleted: !!reply.deletedAt }
      : null,
    reactions,
  };
}

export const groupReactions = (rows) => {
  const by = new Map();
  for (const r of rows) {
    if (!by.has(r.emoji)) by.set(r.emoji, []);
    by.get(r.emoji).push(r.userId.toString());
  }
  return [...by].map(([emoji, userIds]) => ({ emoji, userIds }));
};

// Two bulk queries (replies + reactions) for a whole page instead of N+1.
export async function hydrate(messages) {
  const replyIds = [...new Set(messages.map((m) => m.replyTo?.toString()).filter(Boolean))];
  const [replies, reactionRows] = await Promise.all([
    replyIds.length ? Message.find({ _id: { $in: replyIds } }) : [],
    messages.length ? MessageReaction.find({ messageId: { $in: messages.map((m) => m._id) } }) : [],
  ]);
  const replyMap = new Map(replies.map((r) => [r._id.toString(), r]));
  const reactMap = new Map();
  for (const r of reactionRows) {
    const k = r.messageId.toString();
    if (!reactMap.has(k)) reactMap.set(k, []);
    reactMap.get(k).push(r);
  }
  return messages.map((m) => serialize(m, { reply: m.replyTo ? replyMap.get(m.replyTo.toString()) : null, reactions: groupReactions(reactMap.get(m._id.toString()) || []) }));
}

export async function getHistory(me, conversationId, { before, limit }) {
  await requireMembership(me._id, conversationId);
  const filter = { conversationId };
  if (before) filter._id = { $lt: before };
  const rows = await Message.find(filter).sort({ _id: -1 }).limit(limit + 1);
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit).reverse(); // oldest → newest for rendering
  return { messages: await hydrate(page), hasMore };
}

export async function sendMessage(me, { conversationId, clientId, text, replyToId }) {
  const convo = await requireMembership(me._id, conversationId);

  const existing = await Message.findOne({ senderId: me._id, clientId });
  if (existing) return { message: (await hydrate([existing]))[0], duplicate: true };

  let reply = null;
  if (replyToId) {
    reply = await Message.findOne({ _id: replyToId, conversationId: convo._id });
    if (!reply) throw new ApiError(400, 'INVALID_REPLY', 'The message you replied to no longer exists.');
  }

  const recipients = convo.members.filter((m) => !m.equals(me._id));
  const delivered = recipients.every((r) => isOnline(r)); // recipient has a live socket right now
  const now = new Date();

  let doc;
  try {
    doc = await Message.create({ conversationId: convo._id, senderId: me._id, clientId, text, replyTo: reply?._id ?? null, deliveredAt: delivered ? now : null });
  } catch (err) {
    if (err?.code === 11000) { // concurrent retry with same clientId
      const dup = await Message.findOne({ senderId: me._id, clientId });
      return { message: (await hydrate([dup]))[0], duplicate: true };
    }
    throw err;
  }

  await Promise.all([
    Conversation.updateOne({ _id: convo._id }, { lastMessage: { messageId: doc._id, senderId: me._id, text: preview(text), deleted: false, at: doc.createdAt }, lastMessageAt: doc.createdAt }),
    ConversationMember.updateMany({ conversationId: convo._id, userId: { $in: recipients } }, { $inc: { unreadCount: 1 } }),
  ]);

  const message = serialize(doc, { reply });
  emitToUsers(convo.members, 'message:new', { message });
  return { message, duplicate: false };
}

async function loadOwnMessage(me, messageId) {
  const m = await Message.findById(messageId);
  if (!m) throw new ApiError(404, 'NOT_FOUND', 'Message not found.');
  await requireMembership(me._id, m.conversationId); // also proves membership
  if (!m.senderId.equals(me._id)) throw new ApiError(403, 'FORBIDDEN', 'You can only change your own messages.');
  if (m.deletedAt) throw new ApiError(400, 'ALREADY_DELETED', 'This message was deleted.');
  return m;
}

async function syncLastMessage(m, patch) {
  await Conversation.updateOne({ _id: m.conversationId, 'lastMessage.messageId': m._id }, { $set: patch });
}

export async function editMessage(me, { messageId, text }) {
  const m = await loadOwnMessage(me, messageId);
  if (Date.now() - m.createdAt.getTime() > EDIT_WINDOW_MS) throw new ApiError(400, 'EDIT_WINDOW_CLOSED', 'Messages can only be edited for 15 minutes.');
  m.text = text;
  m.editedAt = new Date();
  await m.save();
  await syncLastMessage(m, { 'lastMessage.text': preview(text) });
  const [message] = await hydrate([m]);
  const convo = await Conversation.findById(m.conversationId);
  emitToUsers(convo.members, 'message:edit', { message });
  return message;
}

export async function deleteMessage(me, { messageId }) {
  const m = await loadOwnMessage(me, messageId);
  m.deletedAt = new Date();
  m.text = ''; // content is actually removed, not just hidden
  await m.save();
  await MessageReaction.deleteMany({ messageId: m._id });
  await syncLastMessage(m, { 'lastMessage.text': '', 'lastMessage.deleted': true });
  const convo = await Conversation.findById(m.conversationId);
  emitToUsers(convo.members, 'message:delete', { conversationId: m.conversationId.toString(), messageId: m._id.toString() });
  return { messageId: m._id.toString() };
}

export async function reactToMessage(me, { messageId, emoji }) {
  const m = await Message.findById(messageId);
  if (!m || m.deletedAt) throw new ApiError(404, 'NOT_FOUND', 'Message not found.');
  const convo = await requireMembership(me._id, m.conversationId);
  if (emoji) await MessageReaction.findOneAndUpdate({ messageId: m._id, userId: me._id }, { $set: { emoji, conversationId: m.conversationId } }, { upsert: true });
  else await MessageReaction.deleteOne({ messageId: m._id, userId: me._id });
  const reactions = groupReactions(await MessageReaction.find({ messageId: m._id }));
  emitToUsers(convo.members, 'message:react', { conversationId: m.conversationId.toString(), messageId: m._id.toString(), reactions });
  return { messageId: m._id.toString(), reactions };
}

export async function markRead(me, { conversationId, upToMessageId }) {
  const convo = await requireMembership(me._id, conversationId);
  const now = new Date();
  const base = { conversationId: convo._id, senderId: { $ne: me._id }, _id: { $lte: upToMessageId }, readAt: null };
  await Message.updateMany({ ...base, deliveredAt: null }, { deliveredAt: now });
  const res = await Message.updateMany(base, { readAt: now });

  const unread = await Message.countDocuments({ conversationId: convo._id, senderId: { $ne: me._id }, readAt: null, deletedAt: null });
  await ConversationMember.updateOne({ conversationId: convo._id, userId: me._id }, { unreadCount: unread, lastReadAt: now });

  // Sender sees blue ticks; the reader's other devices clear their unread badge.
  emitToUsers(convo.members, 'message:read', { conversationId: convo._id.toString(), readerId: me._id.toString(), upToMessageId, at: now, unreadCount: unread });
  return { updated: res.modifiedCount, unreadCount: unread };
}

// When a user comes online, everything sent to them while offline becomes "delivered".
export async function markDeliveredOnConnect(userId) {
  const mine = await ConversationMember.find({ userId }).lean();
  if (!mine.length) return;
  const pending = await Message.find({ conversationId: { $in: mine.map((m) => m.conversationId) }, senderId: { $ne: userId }, deliveredAt: null }).select('_id conversationId senderId').limit(2000);
  if (!pending.length) return;
  const now = new Date();
  await Message.updateMany({ _id: { $in: pending.map((p) => p._id) } }, { deliveredAt: now });
  const groups = new Map();
  for (const p of pending) {
    const k = `${p.conversationId}:${p.senderId}`;
    if (!groups.has(k)) groups.set(k, { conversationId: p.conversationId.toString(), senderId: p.senderId.toString(), messageIds: [] });
    groups.get(k).messageIds.push(p._id.toString());
  }
  for (const g of groups.values()) emitToUsers([g.senderId], 'message:delivered', { conversationId: g.conversationId, messageIds: g.messageIds, at: now });
}
