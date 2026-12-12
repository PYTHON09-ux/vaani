import { asyncHandler } from '../utils/asyncHandler.js';
import { ok } from '../utils/response.js';
import { iceServers, listHistory } from '../services/call.service.js';

export const history = asyncHandler(async (req, res) => ok(res, await listHistory(req.auth.user, req.query)));
export const ice = asyncHandler(async (req, res) => { res.set('Cache-Control', 'no-store'); ok(res, iceServers(req.auth.user._id)); });
