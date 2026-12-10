import { asyncHandler } from '../utils/asyncHandler.js';
import { ok } from '../utils/response.js';
import { ApiError } from '../utils/ApiError.js';
import { User } from '../models/User.js';
import { usernameSchema } from '../validators.js';

export const updateProfile = asyncHandler(async (req, res) => {
  const user = req.auth.user;
  const { username, displayName, about } = req.body;
  const setup = user.status === 'pending_profile';

  if (setup && !username) throw new ApiError(400, 'VALIDATION_ERROR', 'Choose a username.', { username: ['Choose a username'] });
  if (!setup && username && username !== user.username) {
    throw new ApiError(400, 'USERNAME_LOCKED', 'Usernames cannot be changed yet.');
  }

  user.displayName = displayName;
  if (about !== undefined) user.about = about;
  if (setup) {
    user.username = username;
    user.status = 'active';
  }
  try {
    await user.save();
  } catch (err) {
    if (err?.code === 11000) throw new ApiError(409, 'USERNAME_TAKEN', 'That username is taken.', { username: ['That username is taken'] });
    throw err;
  }
  ok(res, { user: user.toSelf() });
});

export const usernameAvailable = asyncHandler(async (req, res) => {
  const parsed = usernameSchema.safeParse(req.query.username);
  if (!parsed.success) return ok(res, { available: false, reason: parsed.error.issues[0].message });
  const taken = await User.exists({ username: parsed.data, _id: { $ne: req.auth.user._id } });
  ok(res, { available: !taken, reason: taken ? 'That username is taken' : null });
});
