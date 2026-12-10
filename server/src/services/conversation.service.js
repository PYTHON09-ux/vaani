import { Conversation, directKeyFor } from '../models/Conversation.js';
import { ConversationMember } from '../models/ConversationMember.js';
import { User, toPublic } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { isOnline } from './realtime.js';

export function peerView(user) {
  return { ...toPublic(user), online: isOnline(user._id), lastSeenAt: user.lastSeenAt };
}

export async function requireMembership(userId, conversationId) {
  const convo = await Conversation.findOne({ _id: conversationId, members: userId });
  if (!convo) throw new ApiError(404, 'NOT_FOUND', 'Conversation not found.');
  return convo;
}

export async function findOrCreateDirect(me, targetId) {
  if (me._id.equals(targetId)) throw new ApiError(400, 'INVALID_TARGET', "You can't message yourself.");
  const target = await User.findOne({ _id: targetId, status: 'active' });
  if (!target) throw new ApiError(404, 'NOT_FOUND', 'User not found.');

  const directKey = directKeyFor(me._id, target._id);
  let convo = await Conversation.findOne({ directKey });
  if (!convo) {
    try {
      convo = await Conversation.create({ type: 'direct', members: [me._id, target._id], directKey, createdBy: me._id });
      await ConversationMember.insertMany([
        { conversationId: convo._id, userId: me._id },
        { conversationId: convo._id, userId: target._id },
      ]);
    } catch (err) {
      if (err?.code !== 11000) throw err;
      convo = await Conversation.findOne({ directKey }); // lost a creation race; reuse the winner
    }
  }
  return { convo, target };
}

const summary = (convo, peer, member) => ({
  id: convo._id.toString(),
  type: convo.type,
  peer: peerView(peer),
  lastMessage: convo.lastMessage?.messageId
    ? {
        id: convo.lastMessage.messageId.toString(),
        senderId: convo.lastMessage.senderId.toString(),
        text: convo.lastMessage.deleted ? null : convo.lastMessage.text,
        deleted: !!convo.lastMessage.deleted,
        at: convo.lastMessage.at,
      }
    : null,
  lastMessageAt: convo.lastMessageAt,
  unreadCount: member?.unreadCount ?? 0,
});

export const summarize = summary;

export async function listConversations(me) {
  const mine = await ConversationMember.find({ userId: me._id }).lean();
  if (!mine.length) return [];
  const convos = await Conversation.find({ _id: { $in: mine.map((m) => m.conversationId) } }).sort({ lastMessageAt: -1, createdAt: -1 });

  // A conversation someone else opened stays hidden until they actually send something.
  const visible = convos.filter((c) => c.lastMessageAt || c.createdBy.equals(me._id));
  const peerIds = visible.map((c) => c.members.find((m) => !m.equals(me._id)));
  const peers = new Map((await User.find({ _id: { $in: peerIds } })).map((u) => [u._id.toString(), u]));
  const memberByConvo = new Map(mine.map((m) => [m.conversationId.toString(), m]));

  return visible
    .map((c, i) => {
      const peer = peers.get(peerIds[i].toString());
      return peer ? summary(c, peer, memberByConvo.get(c._id.toString())) : null;
    })
    .filter(Boolean);
}

export async function getSummaryFor(userId, convo) {
  const peerId = convo.members.find((m) => !m.equals(userId));
  const [peer, member] = await Promise.all([User.findById(peerId), ConversationMember.findOne({ conversationId: convo._id, userId })]);
  return summary(convo, peer, member);
}

export async function searchUsers(me, q) {
  // Prefix search on the indexed, unique username only. Email is never searchable.
  const users = await User.find({ username: { $regex: `^${q}` }, status: 'active', _id: { $ne: me._id } }).sort({ username: 1 }).limit(20);
  return users.map((u) => toPublic(u));
}
