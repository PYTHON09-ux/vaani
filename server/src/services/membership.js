import { Conversation } from '../models/Conversation.js';
import { ConversationMember } from '../models/ConversationMember.js';
import { ApiError } from '../utils/ApiError.js';

// Authoritative membership check used by REST and sockets. Returns the conversation and the caller's role.
export async function requireMember(userId, conversationId) {
  const convo = await Conversation.findOne({ _id: conversationId, members: userId });
  if (!convo) throw new ApiError(404, 'NOT_FOUND', 'Conversation not found.');
  const member = await ConversationMember.findOne({ conversationId: convo._id, userId });
  return { convo, member, role: member?.role ?? 'member' };
}

// Short-lived cache ONLY for high-frequency, low-risk events (typing). Anything that writes uses requireMember.
const cache = new Map();
export async function typingTargets(userId, conversationId) {
  const key = `${userId}:${conversationId}`;
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit.members;
  const { convo } = await requireMember(userId, conversationId);
  cache.set(key, { members: convo.members, exp: Date.now() + 30_000 });
  if (cache.size > 5000) cache.clear();
  return convo.members;
}
export const invalidateMembership = () => cache.clear(); // membership changed: drop everything (cheap, rare)
