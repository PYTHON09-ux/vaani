import { ApiError } from '../utils/ApiError.js';

// Every group rule lives here so the REST controllers and Socket.IO handlers can't drift apart.
const RANK = { owner: 3, admin: 2, member: 1 };
export const isAdmin = (role) => RANK[role] >= RANK.admin;

const isGroup = (c) => c.type === 'group';

export const can = {
  send: (c, role) => !isGroup(c) || !c.settings?.announcementOnly || isAdmin(role),
  addMembers: (c, role) => isGroup(c) && (isAdmin(role) || !!c.settings?.membersCanAddMembers),
  editInfo: (c, role) => isGroup(c) && (isAdmin(role) || !!c.settings?.membersCanEditInfo),
  pin: (c, role) => !isGroup(c) || isAdmin(role) || !!c.settings?.membersCanPin,
  manageGroup: (c, role) => isGroup(c) && isAdmin(role), // settings, invites
  setDisappearing: (c, role) => !isGroup(c) || isAdmin(role),
  remove: (actor, target) => (actor === 'owner' ? target !== 'owner' : actor === 'admin' ? target === 'member' : false),
  setRole: (actor, target, next) => {
    if (target === 'owner' || !['admin', 'member'].includes(next)) return false;
    if (actor === 'owner') return true;
    return actor === 'admin' && target === 'member' && next === 'admin'; // admins can promote, only the owner can demote
  },
};

export function assert(allowed, message = 'You do not have permission to do that.') {
  if (!allowed) throw new ApiError(403, 'FORBIDDEN', message);
}
