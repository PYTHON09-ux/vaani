import crypto from 'node:crypto';
import { Attachment } from '../models/Attachment.js';
import { Conversation } from '../models/Conversation.js';
import { ConversationMember } from '../models/ConversationMember.js';
import { GroupInvite } from '../models/GroupInvite.js';
import { Message } from '../models/Message.js';
import { MessageReaction } from '../models/MessageReaction.js';
import { User } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { MAX_GROUP_MEMBERS } from '../config/media.js';
import { emitToUsers } from './realtime.js';
import { requireMember, invalidateMembership } from './membership.js';
import { assert, can } from './permissions.js';
import { getSummaryFor, notifyChanged } from './conversation.service.js';
import { sendSystemMessage } from './message.service.js';
import { deleteAttachments } from './media.service.js';

const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');
const uniq = (ids) => [...new Set(ids.map(String))];

async function activeUsers(ids) {
  const users = await User.find({ _id: { $in: ids }, status: 'active' });
  if (users.length !== ids.length) throw new ApiError(400, 'INVALID_MEMBERS', 'Some people could not be added.');
  return users;
}

async function validateAvatar(me, avatarId) {
  if (!avatarId) return null;
  const a = await Attachment.findOne({ _id: avatarId, ownerId: me._id, purpose: 'avatar', avatarFor: 'group', status: 'ready', kind: 'image' });
  if (!a) throw new ApiError(400, 'INVALID_ATTACHMENT', 'That photo is not available. Upload it again.');
  return a._id;
}

export async function createGroup(me, { name, description = '', memberIds, avatarId }) {
  const ids = uniq(memberIds).filter((id) => id !== me._id.toString());
  if (ids.length < 1) throw new ApiError(400, 'INVALID_MEMBERS', 'Add at least one other person.');
  if (ids.length + 1 > MAX_GROUP_MEMBERS) throw new ApiError(400, 'GROUP_FULL', `Groups can have up to ${MAX_GROUP_MEMBERS} members.`);
  const users = await activeUsers(ids);
  const convo = await Conversation.create({ type: 'group', name, description, avatarId: await validateAvatar(me, avatarId), members: [me._id, ...users.map((u) => u._id)], createdBy: me._id });
  await ConversationMember.insertMany([{ conversationId: convo._id, userId: me._id, role: 'owner' }, ...users.map((u) => ({ conversationId: convo._id, userId: u._id, role: 'member' }))]);
  await sendSystemMessage(convo, me, 'group_created');
  await sendSystemMessage(convo, me, 'members_added', { targets: users });
  notifyChanged(convo);
  return getSummaryFor(me._id, convo);
}

export async function updateGroup(me, id, patch) {
  const { convo, role } = await requireMember(me._id, id);
  if (convo.type !== 'group') throw new ApiError(400, 'NOT_A_GROUP', 'This is not a group.');
  const infoChange = ['name', 'description', 'avatarId'].some((k) => patch[k] !== undefined);
  if (infoChange) assert(can.editInfo(convo, role), 'Only admins can edit group info.');
  if (patch.settings) assert(can.manageGroup(convo, role), 'Only admins can change group settings.');

  if (patch.name !== undefined && patch.name !== convo.name) { convo.name = patch.name; await sendSystemMessage(convo, me, 'name_changed', { data: { name: patch.name } }); }
  if (patch.description !== undefined && patch.description !== convo.description) { convo.description = patch.description; await sendSystemMessage(convo, me, 'description_changed'); }
  if (patch.avatarId !== undefined) { convo.avatarId = await validateAvatar(me, patch.avatarId); await sendSystemMessage(convo, me, 'avatar_changed'); }
  if (patch.settings) {
    for (const [k, v] of Object.entries(patch.settings)) convo.settings[k] = v;
    await sendSystemMessage(convo, me, 'settings_changed');
  }
  await convo.save();
  notifyChanged(convo);
  return getSummaryFor(me._id, convo);
}

export async function addMembers(me, id, userIds) {
  const { convo, role } = await requireMember(me._id, id);
  assert(can.addMembers(convo, role), 'Only admins can add members.');
  const fresh = uniq(userIds).filter((u) => !convo.members.some((m) => m.equals(u)));
  if (!fresh.length) throw new ApiError(400, 'INVALID_MEMBERS', 'Those people are already in the group.');
  if (convo.members.length + fresh.length > MAX_GROUP_MEMBERS) throw new ApiError(400, 'GROUP_FULL', `Groups can have up to ${MAX_GROUP_MEMBERS} members.`);
  const users = await activeUsers(fresh);
  convo.members.push(...users.map((u) => u._id));
  await convo.save();
  await ConversationMember.insertMany(users.map((u) => ({ conversationId: convo._id, userId: u._id, role: 'member' })));
  await sendSystemMessage(convo, me, 'members_added', { targets: users });
  notifyChanged(convo);
  return getSummaryFor(me._id, convo);
}

// Removes a user and scrubs them from receipts of existing messages so "read by everyone" can still complete.
async function detach(convo, userId) {
  convo.members = convo.members.filter((m) => !m.equals(userId));
  await convo.save();
  await ConversationMember.deleteOne({ conversationId: convo._id, userId });
  await Message.updateMany({ conversationId: convo._id, recipients: userId }, { $pull: { recipients: userId, deliveredTo: userId, readBy: userId } });
  invalidateMembership();
}

export async function removeMember(me, id, targetId) {
  const { convo, role } = await requireMember(me._id, id);
  const target = await ConversationMember.findOne({ conversationId: convo._id, userId: targetId });
  if (!target || convo.type !== 'group') throw new ApiError(404, 'NOT_FOUND', 'Member not found.');
  assert(can.remove(role, target.role), 'You cannot remove this member.');
  const user = await User.findById(targetId);
  await detach(convo, targetId);
  await sendSystemMessage(convo, me, 'member_removed', { targets: [user] });
  emitToUsers([targetId], 'conversation:removed', { conversationId: convo._id.toString() });
  notifyChanged(convo);
  return { removed: true };
}

async function destroy(convo) {
  const ids = (await Message.find({ conversationId: convo._id }).select('_id')).map((m) => m._id);
  await Promise.all([
    deleteAttachments({ $or: [{ conversationId: convo._id }, { messageId: { $in: ids } }] }),
    MessageReaction.deleteMany({ conversationId: convo._id }), Message.deleteMany({ conversationId: convo._id }),
    ConversationMember.deleteMany({ conversationId: convo._id }), GroupInvite.deleteMany({ conversationId: convo._id }),
  ]);
  await Conversation.deleteOne({ _id: convo._id });
}

export async function leaveGroup(me, id) {
  const { convo, member } = await requireMember(me._id, id);
  if (convo.type !== 'group') throw new ApiError(400, 'NOT_A_GROUP', 'You can only leave groups.');
  const others = await ConversationMember.find({ conversationId: convo._id, userId: { $ne: me._id } }).sort({ createdAt: 1 });
  if (!others.length) { await destroy(convo); return { left: true, deleted: true }; }
  if (member.role === 'owner') { // hand ownership to the longest-serving admin, else the longest-serving member
    const heir = others.find((o) => o.role === 'admin') ?? others[0];
    heir.role = 'owner';
    await heir.save();
  }
  await detach(convo, me._id);
  await sendSystemMessage(convo, me, 'member_left');
  emitToUsers([me._id], 'conversation:removed', { conversationId: convo._id.toString() });
  notifyChanged(convo);
  return { left: true, deleted: false };
}

export async function setMemberRole(me, id, targetId, nextRole) {
  const { convo, role } = await requireMember(me._id, id);
  const target = await ConversationMember.findOne({ conversationId: convo._id, userId: targetId });
  if (!target) throw new ApiError(404, 'NOT_FOUND', 'Member not found.');
  assert(can.setRole(role, target.role, nextRole), 'You cannot change this member\'s role.');
  target.role = nextRole;
  await target.save();
  await sendSystemMessage(convo, me, 'role_changed', { targets: [await User.findById(targetId)], data: { role: nextRole } });
  notifyChanged(convo);
  return { role: nextRole };
}

// ---- Invite links ----
export async function createInvite(me, id, { expiresInHours }) {
  const { convo, role } = await requireMember(me._id, id);
  assert(can.manageGroup(convo, role), 'Only admins can create invite links.');
  const token = crypto.randomBytes(24).toString('base64url');
  const invite = await GroupInvite.create({ conversationId: convo._id, tokenHash: hashToken(token), createdBy: me._id, expiresAt: new Date(Date.now() + expiresInHours * 3600_000) });
  return { id: invite._id.toString(), token, path: `/join/${token}`, expiresAt: invite.expiresAt }; // the raw token is only ever returned here
}

export async function listInvites(me, id) {
  const { convo, role } = await requireMember(me._id, id);
  assert(can.manageGroup(convo, role), 'Only admins can see invite links.');
  const rows = await GroupInvite.find({ conversationId: convo._id, revokedAt: null, expiresAt: { $gt: new Date() } }).sort({ createdAt: -1 });
  return rows.map((i) => ({ id: i._id.toString(), expiresAt: i.expiresAt, uses: i.uses, createdAt: i.createdAt }));
}

export async function revokeInvite(me, id, inviteId) {
  const { convo, role } = await requireMember(me._id, id);
  assert(can.manageGroup(convo, role), 'Only admins can revoke invite links.');
  const r = await GroupInvite.updateOne({ _id: inviteId, conversationId: convo._id, revokedAt: null }, { revokedAt: new Date() });
  if (!r.modifiedCount) throw new ApiError(404, 'NOT_FOUND', 'Invite not found.');
  return { revoked: true };
}

async function findValidInvite(token) {
  const invite = await GroupInvite.findOne({ tokenHash: hashToken(String(token)), revokedAt: null, expiresAt: { $gt: new Date() } });
  const convo = invite && (await Conversation.findById(invite.conversationId));
  if (!invite || !convo) throw new ApiError(404, 'INVITE_INVALID', 'This invite link is invalid or has expired.');
  return { invite, convo };
}

export async function previewInvite(me, token) {
  const { convo } = await findValidInvite(token);
  const isMember = convo.members.some((m) => m.equals(me._id));
  return { name: convo.name, description: convo.description, memberCount: convo.members.length, avatarId: convo.avatarId?.toString() ?? null, alreadyMember: isMember, conversationId: isMember ? convo._id.toString() : null };
}

export async function joinByInvite(me, token) {
  const { invite, convo } = await findValidInvite(token);
  if (convo.members.some((m) => m.equals(me._id))) return { conversationId: convo._id.toString(), joined: false };
  if (convo.members.length >= MAX_GROUP_MEMBERS) throw new ApiError(400, 'GROUP_FULL', 'This group is full.');
  convo.members.push(me._id);
  await convo.save();
  await ConversationMember.create({ conversationId: convo._id, userId: me._id, role: 'member' });
  await GroupInvite.updateOne({ _id: invite._id }, { $inc: { uses: 1 } });
  await sendSystemMessage(convo, me, 'member_joined_via_link');
  notifyChanged(convo);
  return { conversationId: convo._id.toString(), joined: true };
}
