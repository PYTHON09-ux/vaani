import { z } from 'zod';

const oid = z.string().regex(/^[a-f0-9]{24}$/, 'Invalid id');

// A single emoji "grapheme" containing a pictographic character.
const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
export const isSingleEmoji = (s) =>
  typeof s === 'string' && s.length <= 16 && [...segmenter.segment(s)].length === 1 && /\p{Extended_Pictographic}/u.test(s);

export const emojiSchema = z.string().refine(isSingleEmoji, 'Use a single emoji');
export const messageText = z.string().transform((s) => s.trim()).pipe(z.string().min(1, 'Message is empty').max(4000, 'Message is too long'));

export const sendPayload = z.object({ conversationId: oid, clientId: z.string().min(8).max(64).regex(/^[\w-]+$/), text: messageText, replyToId: oid.nullish() }).strict();
export const editPayload = z.object({ messageId: oid, text: messageText }).strict();
export const deletePayload = z.object({ messageId: oid }).strict();
export const reactPayload = z.object({ messageId: oid, emoji: emojiSchema.nullable() }).strict();
export const readPayload = z.object({ conversationId: oid, upToMessageId: oid }).strict();
export const typingPayload = z.object({ conversationId: oid }).strict();

export const userSearchQuery = z.object({ q: z.string().trim().toLowerCase().min(2).max(24).regex(/^[a-z0-9_]+$/) });
export const createConversationBody = z.object({ userId: oid }).strict();
export const conversationIdParam = z.object({ id: oid });
export const historyQuery = z.object({ before: oid.optional(), limit: z.coerce.number().int().min(1).max(50).default(30) });
