# Socket.IO events (Phase 2)

**Handshake:** same-origin, authenticated by the HttpOnly `vaani_sid` cookie. The server checks the `Origin` header against `CLIENT_ORIGIN`, loads the session, and requires `status: active`. Identity is taken from the session only. Each socket joins `user:<userId>` and `session:<sessionId>`; revoking a session (device sign-out / logout) disconnects its sockets.

**Acks:** every client→server event takes an ack callback and receives `{ ok: true, data }` or `{ ok: false, error: { code, message } }`. Payloads are validated with strict Zod schemas, so unknown fields (e.g. a spoofed `senderId`) are rejected. Limits: `message:send` ≈ 2/s sustained (burst 20); other actions ≈ 4/s (burst 40).

## Client → server
| Event | Payload | Ack data |
|---|---|---|
| `message:send` | `{ conversationId, clientId, text, replyToId? }` | `{ message }` (idempotent on `clientId`) |
| `message:edit` | `{ messageId, text }` (own message, within 15 min) | `{ message }` |
| `message:delete` | `{ messageId }` (own message; content is erased) | `{ messageId }` |
| `message:react` | `{ messageId, emoji \| null }` (one reaction per user) | `{ messageId, reactions }` |
| `message:read` | `{ conversationId, upToMessageId }` | `{ updated, unreadCount }` |
| `typing:start` / `typing:stop` | `{ conversationId }` | `{}` |

## Server → client
| Event | Payload | Sent to |
|---|---|---|
| `message:new` | `{ message }` | all members (including the sender's other devices) |
| `message:edit` | `{ message }` | all members |
| `message:delete` | `{ conversationId, messageId }` | all members |
| `message:react` | `{ conversationId, messageId, reactions: [{emoji, userIds}] }` | all members |
| `message:delivered` | `{ conversationId, messageIds, at }` | the sender |
| `message:read` | `{ conversationId, readerId, upToMessageId, at, unreadCount }` | all members |
| `typing:start` / `typing:stop` | `{ conversationId, userId }` | the other members |
| `presence:update` | `{ userId, online, lastSeenAt }` | users sharing a conversation with them |

**Message status:** `sending` and `failed` exist only on the client; the server reports `sent`, `delivered` (recipient had a live socket when sent, or later connected) and `read`.

`conversation:join/leave` from the original spec are not needed for 1:1 chats because delivery is by per-user rooms; they return with groups in Phase 3.

## Known limitations
- Presence and the socket registry are in-process memory. Running more than one API instance needs the Socket.IO Redis adapter and Redis-backed presence (Phase 7).
- Privacy controls for last seen, online status, read receipts and typing are **not enforced yet** (Phase 6); everyone you chat with sees them.
- Receipts are single-recipient (`deliveredAt`/`readAt` on the message). Groups will need a per-recipient receipt collection, with a migration.
