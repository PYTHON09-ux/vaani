import { Conversation, directKeyFor } from '../models/Conversation.js';
import { ConversationMember } from '../models/ConversationMember.js';
import { User, toPublic } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { DISAPPEARING_OPTIONS } from '../config/media.js';
import { isOnline, emitToUsers } from './realtime.js';
import { requireMember, invalidateMembership } from './membership.js';
import { assert, can } from './permissions.js';
import { sendSystemMessage } from './message.service.js';

export const peerView = (user) => ({ ...toPublic(user), online: isOnline(user._id), lastSeenAt: user.lastSeenAt });

export async function findOrCreateDirect(me, targetId) {
  if (me._id.equals(targetId)) throw new ApiError(400, 'INVALID_TARGET', "You can't message yourself.");
  const target = await User.findOne({ _id: targetId, status: 'active' });
  if (!target) throw new ApiError(404, 'NOT_FOUND', 'User not found.');

  const directKey = directKeyFor(me._id, target._id);
  let convo = await Conversation.findOne({ directKey });
  if (!convo) {
    try {
      convo = await Conversation.create({ type: 'direct', members: [me._id, target._id], directKey, createdBy: me._id });
      await ConversationMember.insertMany([{ conversationId: convo._id, userId: me._id }, { conversationId: convo._id, userId: target._id }]);
    } catch (err) {
      if (err?.code !== 11000) throw err;
      convo = await Conversation.findOne({ directKey }); // lost a creation race; reuse the winner
    }
  }
  return { convo, target };
}

// `peer` only for direct chats. Everything else a client needs to render the list row and header.
export function summarize(convo, { peer, member }) {
  const direct = convo.type === 'direct';
  const lm = convo.lastMessage;
  return {
    id: convo._id.toString(),
    type: convo.type,
    title: direct ? peer.displayName : convo.name,
    avatarId: direct ? (peer.avatarId ? peer.avatarId.toString() : null) : convo.avatarId ? convo.avatarId.toString() : null,
    peer: direct ? peerView(peer) : undefined,
    group: direct ? undefined : { description: convo.description, memberCount: convo.members.length, myRole: member?.role ?? 'member', settings: convo.settings },
    disappearingSeconds: convo.disappearingSeconds,
    lastMessage: lm?.messageId ? { id: lm.messageId.toString(), senderId: lm.senderId.toString(), senderName: lm.senderName ?? null, kind: lm.kind ?? 'text', text: lm.deleted ? null : lm.text, deleted: !!lm.deleted, at: lm.at } : null,
    lastMessageAt: convo.lastMessageAt,
    unreadCount: member?.unreadCount ?? 0,
    mutedUntil: member?.mutedUntil && member.mutedUntil > new Date() ? member.mutedUntil : null,
  };
}

export async function listConversations(me) {
  const mine = await ConversationMember.find({ userId: me._id }).lean();
  if (!mine.length) return [];
  const convos = await Conversation.find({ _id: { $in: mine.map((m) => m.conversationId) } }).sort({ lastMessageAt: -1, createdAt: -1 });
  // A direct chat someone else opened stays hidden until they actually send something.
  const visible = convos.filter((c) => c.type === 'group' || c.lastMessageAt || c.createdBy.equals(me._id));
  const peerIds = visible.filter((c) => c.type === 'direct').map((c) => c.members.find((m) => !m.equals(me._id)));
  const peers = new Map((await User.find({ _id: { $in: peerIds } })).map((u) => [u._id.toString(), u]));
  const memberBy = new Map(mine.map((m) => [m.conversationId.toString(), m]));
  return visible.map((c) => {
    const member = memberBy.get(c._id.toString());
    if (c.type === 'group') return summarize(c, { member });
    const peer = peers.get(c.members.find((m) => !m.equals(me._id)).toString());
    return peer ? summarize(c, { peer, member }) : null;
  }).filter(Boolean);
}

export async function getSummaryFor(userId, convo) {
  const member = await ConversationMember.findOne({ conversationId: convo._id, userId });
  if (convo.type === 'group') return summarize(convo, { member });
  const peer = await User.findById(convo.members.find((m) => !m.equals(userId)));
  return summarize(convo, { peer, member });
}

export async function getConversationDetails(me, conversationId) {
  const { convo } = await requireMember(me._id, conversationId);
  const conversation = await getSummaryFor(me._id, convo);
  if (convo.type !== 'group') return { conversation, members: [] };
  const [rows, users] = await Promise.all([ConversationMember.find({ conversationId: convo._id }), User.find({ _id: { $in: convo.members } })]);
  const role = new Map(rows.map((r) => [r.userId.toString(), r.role]));
  const order = { owner: 0, admin: 1, member: 2 };
  const members = users.map((u) => ({ ...peerView(u), role: role.get(u._id.toString()) ?? 'member' })).sort((a, b) => order[a.role] - order[b.role] || a.displayName.localeCompare(b.displayName));
  return { conversation, members };
}

export async function searchUsers(me, q) {
  // Prefix search on the indexed, unique username only. Email is never searchable.
  const users = await User.find({ username: { $regex: `^${q}` }, status: 'active', _id: { $ne: me._id } }).sort({ username: 1 }).limit(20);
  return users.map((u) => toPublic(u));
}

export const notifyChanged = (convo, extraUserIds = []) => {
  invalidateMembership();
  emitToUsers([...convo.members, ...extraUserIds], 'conversation:changed', { conversationId: convo._id.toString() });
};

export async function setDisappearing(me, conversationId, seconds) {
  if (!DISAPPEARING_OPTIONS.includes(seconds)) throw new ApiError(400, 'VALIDATION_ERROR', 'Choose off, 24 hours, 7 days or 30 days.');
  const { convo, role } = await requireMember(me._id, conversationId);
  assert(can.setDisappearing(convo, role), 'Only admins can change disappearing messages.');
  if (convo.disappearingSeconds === seconds) return getSummaryFor(me._id, convo);
  convo.disappearingSeconds = seconds;
  await convo.save();
  await sendSystemMessage(convo, me, 'disappearing_changed', { data: { seconds } }); // visible notice in the chat
  notifyChanged(convo);
  return getSummaryFor(me._id, convo);
}

const MUTE = { off: null, '8h': 8 * 3600_000, '1w': 7 * 24 * 3600_000, forever: 100 * 365 * 24 * 3600_000 };
export async function setMuted(me, conversationId, duration) {
  const { convo } = await requireMember(me._id, conversationId);
  const ms = MUTE[duration];
  await ConversationMember.updateOne({ conversationId: convo._id, userId: me._id }, { mutedUntil: ms ? new Date(Date.now() + ms) : null });
  return getSummaryFor(me._id, convo);
}
