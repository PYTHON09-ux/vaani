import { getStore } from '../../utils/localStore.js';

// Per-user, per-conversation unsent text. Saved locally only; cleared on send and on sign-out.
const key = (userId, conversationId) => `${userId}:${conversationId}`;
export const loadDraft = async (userId, conversationId) => (await getStore().get('drafts', key(userId, conversationId)).catch(() => null))?.text ?? '';
export async function saveDraft(userId, conversationId, text) {
  const store = getStore();
  const k = key(userId, conversationId);
  try { if (text.trim()) await store.put('drafts', k, { text, at: Date.now() }); else await store.del('drafts', k); } catch { /* storage unavailable: drafts are best-effort */ }
}
export const clearDraft = (userId, conversationId) => getStore().del('drafts', key(userId, conversationId)).catch(() => {});
