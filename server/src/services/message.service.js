import crypto from 'node:crypto';
import { Attachment } from '../models/Attachment.js';
import { Conversation } from '../models/Conversation.js';
import { ConversationMember } from '../models/ConversationMember.js';
import { Message } from '../models/Message.js';
import { MessageReaction } from '../models/MessageReaction.js';
import { Sticker } from '../models/Sticker.js';
import { ApiError } from '../utils/ApiError.js';
import { MAX_ATTACHMENTS_PER_MESSAGE, MAX_PINS } from '../config/media.js';
import { requireMember } from './membership.js';
import { assert, can } from './permissions.js';
import { deleteAttachments, serializeAttachment } from './media.service.js';
import { recordRecent } from './sticker.service.js';
import { emitToUsers, isOnline } from './realtime.js';
import { notifyNewMessage } from './push.service.js';
import { logger } from '../utils/logger.js';

export const EDIT_WINDOW_MS = 15 * 60_000;
const clip = (t, n = 120) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
const idStr = (x) => x.toString();

// A message that has passed its expiry is invisible everywhere, even before the sweeper physically deletes it.
export const notExpired = () => ({ $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] });

// Delivered/read once EVERY snapshotted recipient has delivered/read it (direct chats: the one recipient).
export function statusOf(m) {
  const r = (m.recipients ?? []).map(idStr);
  if (!r.length) return 'sent';
  const read = new Set((m.readBy ?? []).map(idStr));
  if (r.every((id) => read.has(id))) return 'read';
  const del = new Set((m.deliveredTo ?? []).map(idStr));
  return r.every((id) => del.has(id)) ? 'delivered' : 'sent';
}

export function previewFor(type, attachments, text) {
  if (type === 'sticker') return { kind: 'sticker', text: 'Sticker' };
  if (type === 'media' && attachments.length) {
    const a = attachments[0];
    const label = a.voice ? '🎤 Voice message' : a.kind === 'image' ? '📷 Photo' : a.kind === 'video' ? '🎥 Video' : a.kind === 'audio' ? '🎵 Audio' : `📄 ${clip(a.name, 40)}`;
    return { kind: a.voice ? 'voice' : a.kind, text: text ? `${label}: ${clip(text, 80)}` : label };
  }
  return { kind: 'text', text: clip(text) };
}

export function serialize(m, { reply = null, reactions = [], attachments = [], sticker = null } = {}) {
  const deleted = !!m.deletedAt;
  return {
    id: idStr(m._id),
    conversationId: idStr(m.conversationId),
    senderId: idStr(m.senderId),
    clientId: m.clientId,
    type: m.type,
    text: deleted ? null : m.text,
    deleted,
    editedAt: m.editedAt,
    createdAt: m.createdAt,
    expiresAt: m.expiresAt,
    pinnedAt: deleted ? null : m.pinnedAt,
    status: statusOf(m),
    attachments: deleted ? [] : attachments.map(serializeAttachment),
    sticker: !deleted && sticker ? { id: idStr(sticker._id), label: sticker.label, emoji: sticker.emoji } : null,
    system: m.type === 'system' ? { kind: m.system.kind, actorId: idStr(m.system.actorId), actorName: m.system.actorName, targets: (m.system.targets ?? []).map((t) => ({ id: idStr(t.id), name: t.name })), data: m.system.data ?? null } : null,
    replyTo: reply ? { id: idStr(reply._id), senderId: idStr(reply.senderId), text: reply.deletedAt ? null : previewFor(reply.type, [], reply.text).text, deleted: !!reply.deletedAt } : null,
    reactions,
  };
}

export const groupReactions = (rows) => {
  const by = new Map();
  for (const r of rows) { if (!by.has(r.emoji)) by.set(r.emoji, []); by.get(r.emoji).push(idStr(r.userId)); }
  return [...by].map(([emoji, userIds]) => ({ emoji, userIds }));
};

// Bulk-load replies, reactions, attachments and stickers for a page (4 queries, not N+1).
export async function hydrate(messages) {
  if (!messages.length) return [];
  const replyIds = [...new Set(messages.map((m) => m.replyTo && idStr(m.replyTo)).filter(Boolean))];
  const attIds = messages.flatMap((m) => m.attachments ?? []);
  const stickerIds = [...new Set(messages.map((m) => m.stickerId && idStr(m.stickerId)).filter(Boolean))];
  const [replies, reactionRows, atts, stickers] = await Promise.all([
    replyIds.length ? Message.find({ _id: { $in: replyIds } }) : [],
    MessageReaction.find({ messageId: { $in: messages.map((m) => m._id) } }),
    attIds.length ? Attachment.find({ _id: { $in: attIds } }) : [],
    stickerIds.length ? Sticker.find({ _id: { $in: stickerIds } }).select('-svg') : [],
  ]);
  const replyMap = new Map(replies.map((r) => [idStr(r._id), r]));
  const attMap = new Map(atts.map((a) => [idStr(a._id), a]));
  const stickerMap = new Map(stickers.map((s) => [idStr(s._id), s]));
  const reactMap = new Map();
  for (const r of reactionRows) { const k = idStr(r.messageId); if (!reactMap.has(k)) reactMap.set(k, []); reactMap.get(k).push(r); }
  return messages.map((m) => serialize(m, {
    reply: m.replyTo ? replyMap.get(idStr(m.replyTo)) : null,
    reactions: groupReactions(reactMap.get(idStr(m._id)) ?? []),
    attachments: (m.attachments ?? []).map((id) => attMap.get(idStr(id))).filter(Boolean),
    sticker: m.stickerId ? stickerMap.get(idStr(m.stickerId)) : null,
  }));
}

export async function getHistory(me, conversationId, { before, limit }) {
  await requireMember(me._id, conversationId);
  const filter = { $and: [{ conversationId }, notExpired()] };
  if (before) filter.$and.push({ _id: { $lt: before } });
  const rows = await Message.find(filter).sort({ _id: -1 }).limit(limit + 1);
  return { messages: await hydrate(rows.slice(0, limit).reverse()), hasMore: rows.length > limit };
}

async function touchConversation(convo, doc, preview, senderName) {
  await Conversation.updateOne({ _id: convo._id }, {
    lastMessage: { messageId: doc._id, senderId: doc.senderId, senderName, kind: preview.kind, text: preview.text, deleted: false, at: doc.createdAt },
    lastMessageAt: doc.createdAt,
  });
}

export async function sendMessage(me, { conversationId, clientId, text = '', replyToId, attachmentIds = [], stickerId }) {
  const { convo, role } = await requireMember(me._id, conversationId);
  assert(can.send(convo, role), 'Only admins can send messages in this group.');

  const existing = await Message.findOne({ senderId: me._id, clientId });
  if (existing) return { message: (await hydrate([existing]))[0], duplicate: true };

  const uniqueAtt = [...new Set(attachmentIds)];
  if (uniqueAtt.length > MAX_ATTACHMENTS_PER_MESSAGE) throw new ApiError(400, 'TOO_MANY_ATTACHMENTS', `You can attach up to ${MAX_ATTACHMENTS_PER_MESSAGE} files.`);

  let attachments = [];
  if (uniqueAtt.length) {
    attachments = await Attachment.find({ _id: { $in: uniqueAtt }, ownerId: me._id, conversationId: convo._id, purpose: 'message', status: 'ready', messageId: null });
    if (attachments.length !== uniqueAtt.length) throw new ApiError(400, 'INVALID_ATTACHMENT', 'One of the attachments is missing or already used.');
    if (attachments.some((a) => a.voice) && attachments.length > 1) throw new ApiError(400, 'INVALID_ATTACHMENT', 'A voice message is sent on its own.');
  }
  let sticker = null;
  if (stickerId) {
    sticker = await Sticker.findById(stickerId).select('-svg');
    if (!sticker) throw new ApiError(400, 'INVALID_STICKER', 'That sticker does not exist.');
  }
  let reply = null;
  if (replyToId) {
    reply = await Message.findOne({ _id: replyToId, conversationId: convo._id, type: { $ne: 'system' } });
    if (!reply) throw new ApiError(400, 'INVALID_REPLY', 'The message you replied to no longer exists.');
  }

  const recipients = convo.members.filter((m) => !m.equals(me._id));
  const now = new Date();
  const type = sticker ? 'sticker' : attachments.length ? 'media' : 'text';
  const preview = previewFor(type, attachments, text);

  let doc;
  try {
    doc = await Message.create({
      conversationId: convo._id, senderId: me._id, clientId, type, text, stickerId: sticker?._id ?? null,
      attachments: attachments.map((a) => a._id), replyTo: reply?._id ?? null,
      recipients, deliveredTo: recipients.filter((r) => isOnline(r)), readBy: [],
      expiresAt: convo.disappearingSeconds ? new Date(now.getTime() + convo.disappearingSeconds * 1000) : null,
    });
  } catch (err) {
    if (err?.code === 11000) { const dup = await Message.findOne({ senderId: me._id, clientId }); return { message: (await hydrate([dup]))[0], duplicate: true }; }
    throw err;
  }

  if (attachments.length) { // claim atomically so an attachment can never belong to two messages
    const claimed = await Attachment.updateMany({ _id: { $in: attachments.map((a) => a._id) }, messageId: null }, { messageId: doc._id });
    if (claimed.modifiedCount !== attachments.length) {
      await Message.deleteOne({ _id: doc._id });
      throw new ApiError(400, 'INVALID_ATTACHMENT', 'One of the attachments is already used.');
    }
  }

  await Promise.all([
    touchConversation(convo, doc, preview, me.displayName),
    ConversationMember.updateMany({ conversationId: convo._id, userId: { $in: recipients } }, { $inc: { unreadCount: 1 } }),
    sticker ? recordRecent(me._id, sticker._id) : null,
  ]);

  const message = serialize(doc, { reply, attachments, sticker });
  emitToUsers(convo.members, 'message:new', { message });
  notifyNewMessage(convo, doc, me).catch((e) => logger.warn('Push notify failed', { error: e.message })); // fire-and-forget: never delays or fails a send
  return { message, duplicate: false };
}

// Group/admin events shown inline in the chat ("Ravi added Meera"). Not counted as unread.
export async function sendSystemMessage(convo, actor, kind, { targets = [], data = null, notify = convo.members } = {}) {
  const doc = await Message.create({
    conversationId: convo._id, senderId: actor._id, clientId: `sys_${crypto.randomUUID()}`, type: 'system',
    system: { kind, actorId: actor._id, actorName: actor.displayName, targets: targets.map((t) => ({ id: t._id, name: t.displayName })), data },
    recipients: [], deliveredTo: [], readBy: [],
  });
  await touchConversation(convo, doc, { kind: 'system', text: systemText(kind, actor.displayName, targets.map((t) => t.displayName), data) }, actor.displayName);
  emitToUsers(notify, 'message:new', { message: serialize(doc) });
  return doc;
}

export function systemText(kind, actor, targets, data) {
  const t = targets.join(', ');
  switch (kind) {
    case 'group_created': return `${actor} created the group`;
    case 'members_added': return `${actor} added ${t}`;
    case 'member_removed': return `${actor} removed ${t}`;
    case 'member_left': return `${actor} left`;
    case 'member_joined_via_link': return `${actor} joined via invite link`;
    case 'role_changed': return `${actor} ${data?.role === 'admin' ? 'made' : 'removed'} ${t} ${data?.role === 'admin' ? 'an admin' : 'as admin'}`;
    case 'name_changed': return `${actor} renamed the group to “${data?.name}”`;
    case 'description_changed': return `${actor} updated the group description`;
    case 'avatar_changed': return `${actor} changed the group photo`;
    case 'settings_changed': return `${actor} changed group settings`;
    case 'call_missed': return `Missed ${data?.video ? 'video' : 'voice'} call`;
    case 'call_declined': return `${data?.video ? 'Video' : 'Voice'} call declined`;
    case 'call_ended': return `${data?.video ? 'Video' : 'Voice'} call`;
    case 'disappearing_changed': return data?.seconds ? `${actor} turned on disappearing messages` : `${actor} turned off disappearing messages`;
    default: return actor;
  }
}

async function loadOwnMessage(me, messageId) {
  const m = await Message.findById(messageId);
  if (!m || m.type === 'system') throw new ApiError(404, 'NOT_FOUND', 'Message not found.');
  await requireMember(me._id, m.conversationId);
  if (!m.senderId.equals(me._id)) throw new ApiError(403, 'FORBIDDEN', 'You can only change your own messages.');
  if (m.deletedAt) throw new ApiError(400, 'ALREADY_DELETED', 'This message was deleted.');
  return m;
}
const syncLast = (m, patch) => Conversation.updateOne({ _id: m.conversationId, 'lastMessage.messageId': m._id }, { $set: patch });

export async function editMessage(me, { messageId, text }) {
  const m = await loadOwnMessage(me, messageId);
  if (m.type === 'sticker') throw new ApiError(400, 'NOT_EDITABLE', 'Stickers cannot be edited.');
  if (Date.now() - m.createdAt.getTime() > EDIT_WINDOW_MS) throw new ApiError(400, 'EDIT_WINDOW_CLOSED', 'Messages can only be edited for 15 minutes.');
  m.text = text;
  m.editedAt = new Date();
  await m.save();
  const [message] = await hydrate([m]);
  await syncLast(m, { 'lastMessage.text': previewFor(m.type, message.attachments, text).text });
  const convo = await Conversation.findById(m.conversationId);
  emitToUsers(convo.members, 'message:edit', { message });
  return message;
}

export async function deleteMessage(me, { messageId }) {
  const m = await loadOwnMessage(me, messageId);
  m.deletedAt = new Date();
  m.text = ''; // content is removed, not just hidden
  m.pinnedAt = null; m.pinnedBy = null;
  await m.save();
  await Promise.all([MessageReaction.deleteMany({ messageId: m._id }), deleteAttachments({ messageId: m._id })]);
  await syncLast(m, { 'lastMessage.text': '', 'lastMessage.deleted': true });
  const convo = await Conversation.findById(m.conversationId);
  emitToUsers(convo.members, 'message:delete', { conversationId: idStr(m.conversationId), messageId: idStr(m._id) });
  return { messageId: idStr(m._id) };
}

export async function reactToMessage(me, { messageId, emoji }) {
  const m = await Message.findById(messageId);
  if (!m || m.deletedAt || m.type === 'system') throw new ApiError(404, 'NOT_FOUND', 'Message not found.');
  const { convo } = await requireMember(me._id, m.conversationId);
  if (emoji) await MessageReaction.findOneAndUpdate({ messageId: m._id, userId: me._id }, { $set: { emoji, conversationId: m.conversationId } }, { upsert: true });
  else await MessageReaction.deleteOne({ messageId: m._id, userId: me._id });
  const reactions = groupReactions(await MessageReaction.find({ messageId: m._id }));
  emitToUsers(convo.members, 'message:react', { conversationId: idStr(m.conversationId), messageId: idStr(m._id), reactions });
  return { messageId: idStr(m._id), reactions };
}

const statusAfter = (m, userId, { read }) => statusOf({
  recipients: m.recipients,
  deliveredTo: [...m.deliveredTo, userId],
  readBy: read ? [...m.readBy, userId] : m.readBy,
});

export async function markRead(me, { conversationId, upToMessageId }) {
  const { convo } = await requireMember(me._id, conversationId);
  const rows = await Message.find({ conversationId: convo._id, _id: { $lte: upToMessageId }, recipients: me._id, readBy: { $ne: me._id } }).select('recipients deliveredTo readBy').limit(500);
  if (rows.length) await Message.updateMany({ _id: { $in: rows.map((r) => r._id) } }, { $addToSet: { readBy: me._id, deliveredTo: me._id } });
  const statuses = rows.map((r) => ({ id: idStr(r._id), status: statusAfter(r, me._id, { read: true }) }));

  const unread = await Message.countDocuments({ $and: [{ conversationId: convo._id, recipients: me._id, readBy: { $ne: me._id }, deletedAt: null }, notExpired()] });
  const now = new Date();
  await ConversationMember.updateOne({ conversationId: convo._id, userId: me._id }, { unreadCount: unread, lastReadAt: now });
  emitToUsers(convo.members, 'message:read', { conversationId: idStr(convo._id), readerId: idStr(me._id), upToMessageId, at: now, unreadCount: unread, statuses });
  return { updated: rows.length, unreadCount: unread };
}

// Everything sent to a user while they were offline becomes "delivered" for them when they reconnect.
export async function markDeliveredOnConnect(userId) {
  const pending = await Message.find({ recipients: userId, deliveredTo: { $ne: userId } }).select('conversationId senderId recipients deliveredTo readBy').limit(2000);
  if (!pending.length) return;
  await Message.updateMany({ _id: { $in: pending.map((p) => p._id) } }, { $addToSet: { deliveredTo: userId } });
  const groups = new Map();
  for (const p of pending) {
    const k = `${p.conversationId}:${p.senderId}`;
    if (!groups.has(k)) groups.set(k, { conversationId: idStr(p.conversationId), senderId: idStr(p.senderId), statuses: [] });
    groups.get(k).statuses.push({ id: idStr(p._id), status: statusAfter(p, userId, { read: false }) });
  }
  for (const g of groups.values()) emitToUsers([g.senderId], 'message:delivered', { conversationId: g.conversationId, statuses: g.statuses });
}

export async function setPinned(me, { messageId, pinned }) {
  const m = await Message.findById(messageId);
  if (!m || m.deletedAt || m.type === 'system') throw new ApiError(404, 'NOT_FOUND', 'Message not found.');
  const { convo, role } = await requireMember(me._id, m.conversationId);
  assert(can.pin(convo, role), 'Only admins can pin messages in this group.');
  if (pinned && !m.pinnedAt) {
    const count = await Message.countDocuments({ $and: [{ conversationId: convo._id, pinnedAt: { $ne: null }, deletedAt: null }, notExpired()] });
    if (count >= MAX_PINS) throw new ApiError(400, 'PIN_LIMIT', `You can pin up to ${MAX_PINS} messages. Unpin one first.`);
  }
  m.pinnedAt = pinned ? m.pinnedAt ?? new Date() : null;
  m.pinnedBy = pinned ? m.pinnedBy ?? me._id : null;
  await m.save();
  const payload = { conversationId: idStr(convo._id), messageId: idStr(m._id), pinnedAt: m.pinnedAt, pinnedBy: m.pinnedBy ? idStr(m.pinnedBy) : null };
  emitToUsers(convo.members, 'message:pin', payload);
  return payload;
}

export async function listPins(me, conversationId) {
  await requireMember(me._id, conversationId);
  const rows = await Message.find({ $and: [{ conversationId, pinnedAt: { $ne: null }, deletedAt: null }, notExpired()] }).sort({ pinnedAt: -1 }).limit(MAX_PINS);
  return hydrate(rows);
}

// Disappearing-message sweeper. Physically deletes expired messages and their media, repairs the
// conversation preview and unread counters, and tells clients to drop them.
export async function sweepExpired(limit = 500) {
  const now = new Date();
  const rows = await Message.find({ expiresAt: { $ne: null, $lte: now } }).select('conversationId').limit(limit);
  let removed = 0;
  const byConvo = new Map();
  for (const r of rows) { const k = idStr(r.conversationId); if (!byConvo.has(k)) byConvo.set(k, []); byConvo.get(k).push(r._id); }

  for (const [conversationId, ids] of byConvo) {
    await Promise.all([deleteAttachments({ messageId: { $in: ids } }), MessageReaction.deleteMany({ messageId: { $in: ids } })]);
    await Message.deleteMany({ _id: { $in: ids } });
    removed += ids.length;

    const convo = await Conversation.findById(conversationId);
    if (!convo) continue;
    if (convo.lastMessage?.messageId && ids.some((i) => i.equals(convo.lastMessage.messageId))) {
      const last = await Message.findOne({ $and: [{ conversationId: convo._id }, notExpired()] }).sort({ _id: -1 });
      if (last) { const [m] = await hydrate([last]); const p = last.deletedAt ? { kind: 'text', text: '' } : previewFor(last.type, m.attachments, last.text); await Conversation.updateOne({ _id: convo._id }, { lastMessage: { messageId: last._id, senderId: last.senderId, kind: p.kind, text: p.text, deleted: !!last.deletedAt, at: last.createdAt }, lastMessageAt: last.createdAt }); }
      else await Conversation.updateOne({ _id: convo._id }, { $unset: { lastMessage: 1 }, lastMessageAt: null });
    }
    for (const memberId of convo.members) {
      const unread = await Message.countDocuments({ $and: [{ conversationId: convo._id, recipients: memberId, readBy: { $ne: memberId }, deletedAt: null }, notExpired()] });
      await ConversationMember.updateOne({ conversationId: convo._id, userId: memberId }, { unreadCount: unread });
    }
    emitToUsers(convo.members, 'message:expired', { conversationId, messageIds: ids.map(idStr) });
  }

  // Abandoned uploads (never completed) older than an hour.
  const stale = await deleteAttachments({ status: 'pending', createdAt: { $lt: new Date(Date.now() - 3600_000) } });
  // Uploaded but never sent (e.g. an offline outbox entry that was discarded): remove after a day.
  const unclaimed = await deleteAttachments({ status: 'ready', purpose: 'message', messageId: null, createdAt: { $lt: new Date(Date.now() - 24 * 3600_000) } });
  return { removed, staleUploads: stale + unclaimed };
}
