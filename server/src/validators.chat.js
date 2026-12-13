import { z } from 'zod';

const oid = z.string().regex(/^[a-f0-9]{24}$/, 'Invalid id');

// A single emoji "grapheme" containing a pictographic character.
const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
export const isSingleEmoji = (s) =>
  typeof s === 'string' && s.length <= 16 && [...segmenter.segment(s)].length === 1 && /\p{Extended_Pictographic}/u.test(s);

export const emojiSchema = z.string().refine(isSingleEmoji, 'Use a single emoji');
export const messageText = z.string().transform((s) => s.trim()).pipe(z.string().min(1, 'Message is empty').max(4000, 'Message is too long'));

const optionalText = z.string().transform((t) => t.trim()).pipe(z.string().max(4000, 'Message is too long')).optional().default('');
export const sendPayload = z.object({
  conversationId: oid,
  clientId: z.string().min(8).max(64).regex(/^[\w-]+$/),
  text: optionalText, // body, or the caption when attachments are present
  replyToId: oid.nullish(),
  attachmentIds: z.array(oid).max(10).optional().default([]),
  stickerId: oid.nullish(),
}).strict()
  .refine((p) => p.text || p.attachmentIds.length || p.stickerId, { message: 'Message is empty' })
  .refine((p) => !(p.stickerId && (p.text || p.attachmentIds.length)), { message: 'A sticker is sent on its own' });
export const editPayload = z.object({ messageId: oid, text: messageText }).strict();
export const deletePayload = z.object({ messageId: oid }).strict();
export const reactPayload = z.object({ messageId: oid, emoji: emojiSchema.nullable() }).strict();
export const readPayload = z.object({ conversationId: oid, upToMessageId: oid }).strict();
export const pinPayload = z.object({ messageId: oid, pinned: z.boolean() }).strict();
export const typingPayload = z.object({ conversationId: oid }).strict();

export const userSearchQuery = z.object({ q: z.string().trim().toLowerCase().min(2).max(24).regex(/^[a-z0-9_]+$/) });
export const createConversationBody = z.object({ userId: oid }).strict();
export const conversationIdParam = z.object({ id: oid });
export const historyQuery = z.object({ before: oid.optional(), limit: z.coerce.number().int().min(1).max(50).default(30) });

export const uploadBody = z.object({
  purpose: z.enum(['message', 'avatar']).default('message'),
  conversationId: oid.optional(),
  avatarFor: z.enum(['user', 'group']).optional(), // avatar uploads only; a photo for a not-yet-created group uses 'group'
  filename: z.string().min(1).max(200),
  mimeType: z.string().max(100).regex(/^[\w.+-]+\/[\w.+-]+(;.*)?$/, 'Invalid file type'),
  size: z.number().int().min(1).max(64 * 1024 * 1024),
  voice: z.boolean().optional(),
  durationMs: z.number().int().min(0).max(15 * 60_000).optional(),
  waveform: z.array(z.number().int().min(0).max(100)).max(64).optional(),
}).strict();

export const groupCreateBody = z.object({
  name: z.string().trim().min(1, 'Name your group').max(60),
  description: z.string().trim().max(500).optional(),
  memberIds: z.array(oid).min(1).max(255),
  avatarId: oid.nullish(),
}).strict();
export const groupPatchBody = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  description: z.string().trim().max(500).optional(),
  avatarId: oid.nullable().optional(),
  settings: z.object({ membersCanAddMembers: z.boolean(), membersCanEditInfo: z.boolean(), membersCanPin: z.boolean(), announcementOnly: z.boolean() }).partial().strict().optional(),
}).strict();
export const addMembersBody = z.object({ userIds: z.array(oid).min(1).max(100) }).strict();
export const roleBody = z.object({ role: z.enum(['admin', 'member']) }).strict();
export const inviteBody = z.object({ expiresInHours: z.number().int().min(1).max(720).default(168) }).strict();
export const disappearingBody = z.object({ seconds: z.number().int() }).strict();
export const groupMemberParams = z.object({ id: oid, userId: oid });
export const groupInviteParams = z.object({ id: oid, inviteId: oid });
export const tokenParam = z.object({ token: z.string().min(20).max(80).regex(/^[\w-]+$/) });
export const stickerSearchQuery = z.object({ q: z.string().trim().toLowerCase().min(1).max(30) });

export const callInvitePayload = z.object({ conversationId: oid, video: z.boolean() }).strict();
export const callIdPayload = z.object({ callId: oid }).strict();
export const callSignalPayload = z.object({
  callId: oid,
  kind: z.enum(['offer', 'answer', 'ice']),
  data: z.object({}).passthrough().refine((d) => JSON.stringify(d).length <= 20_000, 'Signal too large'),
}).strict();
export const callMediaPayload = z.object({ callId: oid, audio: z.boolean(), video: z.boolean() }).strict();
export const callHistoryQuery = z.object({ before: oid.optional(), limit: z.coerce.number().int().min(1).max(50).default(30) });

export const muteBody = z.object({ duration: z.enum(['off', '8h', '1w', 'forever']) }).strict();
export const pushSubscriptionBody = z.object({
  endpoint: z.string().url().max(2048),
  keys: z.object({ p256dh: z.string().min(16).max(200), auth: z.string().min(8).max(100) }).strict(),
}).strict();
export const pushRemoveBody = z.object({ endpoint: z.string().url().max(2048) }).strict();
export const notificationSettingsBody = z.object({
  enabled: z.boolean(), messages: z.boolean(), groups: z.boolean(), calls: z.boolean(), preview: z.enum(['full', 'sender', 'generic', 'none']),
}).partial().strict();
export const previewQuery = z.object({ kind: z.enum(['message', 'call', 'missed_call']), conversationId: oid, messageId: oid.optional(), callId: oid.optional() });
