# Socket.IO events (Phases 2–3)

**Handshake:** same-origin, authenticated by the HttpOnly `vaani_sid` cookie. The server checks the `Origin` header against `CLIENT_ORIGIN`, loads the session, and requires `status: active`. Identity is taken from the session only. Each socket joins `user:<userId>` and `session:<sessionId>`; revoking a session (device sign-out / logout) disconnects its sockets.

**Acks:** every client→server event takes an ack callback and receives `{ ok: true, data }` or `{ ok: false, error: { code, message } }`. Payloads are validated with strict Zod schemas, so unknown fields (e.g. a spoofed `senderId`) are rejected. Limits: `message:send` ≈ 2/s sustained (burst 20); other actions ≈ 4/s (burst 40).

## Client → server
| Event | Payload | Ack data |
|---|---|---|
| `message:send` | `{ conversationId, clientId, text?, replyToId?, attachmentIds?, stickerId? }` (at least one of text/attachments/sticker; a sticker stands alone) | `{ message }` (idempotent on `clientId`) |
| `message:edit` | `{ messageId, text }` (own message, within 15 min) | `{ message }` |
| `message:delete` | `{ messageId }` (own message; content is erased) | `{ messageId }` |
| `message:react` | `{ messageId, emoji \| null }` (one reaction per user) | `{ messageId, reactions }` |
| `message:read` | `{ conversationId, upToMessageId }` | `{ updated, unreadCount }` |
| `message:pin` | `{ messageId, pinned }` (max 3 pins; group permission applies) | `{ conversationId, messageId, pinnedAt, pinnedBy }` |
| `typing:start` / `typing:stop` | `{ conversationId }` | `{}` |

## Server → client
| Event | Payload | Sent to |
|---|---|---|
| `message:new` | `{ message }` | all members (including the sender's other devices) |
| `message:edit` | `{ message }` | all members |
| `message:delete` | `{ conversationId, messageId }` | all members |
| `message:react` | `{ conversationId, messageId, reactions: [{emoji, userIds}] }` | all members |
| `message:delivered` | `{ conversationId, statuses: [{id, status}] }` | the sender |
| `message:read` | `{ conversationId, readerId, upToMessageId, at, unreadCount, statuses: [{id, status}] }` | all members |
| `message:pin` | `{ conversationId, messageId, pinnedAt, pinnedBy }` | all members |
| `message:expired` | `{ conversationId, messageIds }` | all members |
| `conversation:changed` | `{ conversationId }` (group info, members, roles, settings or disappearing timer changed: refetch) | all members, including newly added ones |
| `conversation:removed` | `{ conversationId }` | the removed/leaving user |
| `typing:start` / `typing:stop` | `{ conversationId, userId }` | the other members |
| `presence:update` | `{ userId, online, lastSeenAt }` | users sharing a conversation with them |

**Message status:** `sending` and `failed` exist only on the client. The server computes `sent` / `delivered` / `read` per message from per-recipient receipts, so in a group a message is `delivered` / `read` only once **every** recipient has it. Clients only ever move a status forward.

**Changed since Phase 2 (breaking for any custom client):** `message:delivered` now carries `statuses` instead of `messageIds`; `message:read` gained `statuses`; message objects gained `type` (`text|media|sticker|system`), `attachments`, `sticker`, `system`, `expiresAt`, `pinnedAt`; conversation summaries gained `title`, `avatarId`, `group`, `disappearingSeconds` (and `peer` is now direct-chat only); `avatarUrl` became `avatarId`.

`conversation:join/leave` from the original spec are not needed for 1:1 chats because delivery is by per-user rooms; they return with groups in Phase 3.

## Calls (1:1)
Client → server (all acked): `call:invite {conversationId, video}` → `{callId, callee}`; `call:accept {callId}`; `call:reject {callId}`; `call:end {callId}`; `call:signal {callId, kind: offer|answer|ice, data}`; `call:media {callId, audio, video}`.
Server → client: `call:incoming {callId, conversationId, video, caller}`; `call:accepted {callId}`; `call:signal {callId, kind, data}`; `call:media {callId, audio, video}`; `call:ended {callId, reason, durationSec}` (`hangup|declined|cancelled|timeout|connection_lost`); `call:handled {callId, outcome}` (another device of yours answered or declined).
Error codes: `BUSY`, `UNAVAILABLE` (callee offline), `ALREADY_IN_CALL`, `NOT_SUPPORTED` (group chats), `CALL_NOT_FOUND`, `INVALID_STATE`. REST: `GET /api/calls` (history), `GET /api/calls/ice-servers`. See `docs/CALLS.md`.

## Known limitations
- Presence and the socket registry are in-process memory. Running more than one API instance needs the Socket.IO Redis adapter and Redis-backed presence (Phase 7).
- Privacy controls for last seen, online status, read receipts and typing are **not enforced yet** (Phase 6); everyone you chat with sees them.
- Receipts are arrays on the message (`recipients`, `deliveredTo`, `readBy`), snapshotted at send time. Fine for groups of up to 256; a very large broadcast model would need a separate collection.
- Presence is shared only with 1:1 contacts, not with every group co-member.
- The typing-event membership cache lasts 30 s, and is cleared in-process on membership changes; other API instances learn within 30 s.
