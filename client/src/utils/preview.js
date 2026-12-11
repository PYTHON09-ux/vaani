// Mirrors the server's preview text so the list updates instantly for optimistic/live messages.
export function previewOf(m) {
  if (m.type === 'system') return systemText(m.system);
  if (m.type === 'sticker') return 'Sticker';
  if (m.type === 'media' && m.attachments?.length) {
    const a = m.attachments[0];
    const label = a.voice ? '🎤 Voice message' : a.kind === 'image' ? '📷 Photo' : a.kind === 'video' ? '🎥 Video' : a.kind === 'audio' ? '🎵 Audio' : `📄 ${a.name}`;
    return m.text ? `${label}: ${m.text}` : label;
  }
  return m.text ?? '';
}

export function systemText(s, meId) {
  const who = (id, name) => (id === meId ? 'You' : name);
  const actor = who(s.actorId, s.actorName);
  const targets = s.targets.map((t) => who(t.id, t.name)).join(', ');
  switch (s.kind) {
    case 'group_created': return `${actor} created the group`;
    case 'members_added': return `${actor} added ${targets}`;
    case 'member_removed': return `${actor} removed ${targets}`;
    case 'member_left': return `${actor} left`;
    case 'member_joined_via_link': return `${actor} joined via invite link`;
    case 'role_changed': return s.data?.role === 'admin' ? `${actor} made ${targets} an admin` : `${actor} removed ${targets} as admin`;
    case 'name_changed': return `${actor} renamed the group to “${s.data?.name}”`;
    case 'description_changed': return `${actor} updated the group description`;
    case 'avatar_changed': return `${actor} changed the group photo`;
    case 'settings_changed': return `${actor} changed group settings`;
    case 'disappearing_changed': return s.data?.seconds ? `${actor} turned on disappearing messages (${DURATIONS[s.data.seconds] ?? 'custom'})` : `${actor} turned off disappearing messages`;
    default: return actor;
  }
}
export const DURATIONS = { 86400: '24 hours', 604800: '7 days', 2592000: '30 days' };
