import { asyncHandler } from '../utils/asyncHandler.js';
import { ok } from '../utils/response.js';
import { findOrCreateDirect, getSummaryFor, listConversations, searchUsers } from '../services/conversation.service.js';
import { getHistory } from '../services/message.service.js';

export const search = asyncHandler(async (req, res) => ok(res, { users: await searchUsers(req.auth.user, req.query.q) }));

export const list = asyncHandler(async (req, res) => ok(res, { conversations: await listConversations(req.auth.user) }));

export const create = asyncHandler(async (req, res) => {
  const { convo } = await findOrCreateDirect(req.auth.user, req.body.userId);
  ok(res, { conversation: await getSummaryFor(req.auth.user._id, convo) });
});

export const history = asyncHandler(async (req, res) => ok(res, await getHistory(req.auth.user, req.params.id, req.query)));
