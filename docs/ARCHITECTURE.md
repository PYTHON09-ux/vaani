# Vaani — Architecture (Phase 1)

## System
React (Vite) SPA → Express REST API (+ Socket.IO from Phase 2) → MongoDB. Redis (shared presence, rate limits, BullMQ) arrives in Phase 7 or when we run more than one instance; S3-compatible storage in Phase 3. Brevo is used only for transactional email.

## Key decisions
- **Sessions, not JWT**: opaque 256-bit token in an HttpOnly cookie, SHA-256 hash stored in MongoDB. Instant revocation, rotation on every login.
- **CSRF**: double-submit cookie (`vaani_csrf` + `X-CSRF-Token`) on all state-changing requests, plus SameSite=Lax.
- **Device = session row** in Phase 1 (label, UA, masked IP, last active, stable `vaani_did` cookie for new-device detection). A separate `Device`/`DeviceKey` model is introduced with E2EE.
- **Brevo via REST** (`/v3/smtp/email`) instead of the SDK: fewer moving parts, no SDK version churn.
- **No account enumeration**: `/auth/otp/request` returns the same shape for new and existing emails; the server picks register vs login.
- **Same-origin in dev** via the Vite proxy, so cookies behave exactly as in production behind one domain.

## Data model (Phase 1)
`User 1—* Session`; `OTPChallenge` is keyed by email (no FK; account may not exist yet). TTL indexes clean up expired challenges/sessions, expiry is also enforced in code.

## API (Phase 1)
| Method | Path | Auth |
|---|---|---|
| GET | /api/auth/csrf | – |
| POST | /api/auth/otp/request | – |
| POST | /api/auth/otp/verify | – |
| GET | /api/auth/me | session |
| POST | /api/auth/logout | session |
| PATCH | /api/users/me/profile | session |
| GET | /api/users/username-available | session |
| GET | /api/devices | session |
| DELETE | /api/devices/:id | session |
| POST | /api/devices/logout-others | session |
| GET | /api/users/search?q= | active profile |
| GET | /api/conversations | active profile |
| POST | /api/conversations `{userId}` | active profile (find-or-create direct chat) |
| GET | /api/conversations/:id/messages?before=&limit= | member |
| GET | /api/conversations/:id | member (summary + group members/roles) |
| GET | /api/conversations/:id/pins | member |
| PUT | /api/conversations/:id/disappearing `{seconds}` | member (admin in groups) |
| POST | /api/groups | active profile |
| PATCH | /api/groups/:id | per-field permission (info vs settings) |
| POST | /api/groups/:id/members | admin, or members if allowed |
| DELETE | /api/groups/:id/members/:userId | owner/admin (hierarchy enforced) |
| PUT | /api/groups/:id/members/:userId/role | owner/admin (see MEDIA.md) |
| POST | /api/groups/:id/leave | member |
| POST/GET | /api/groups/:id/invites | admin |
| DELETE | /api/groups/:id/invites/:inviteId | admin |
| GET/POST | /api/invites/:token, /api/invites/:token/join | signed-in user |
| POST | /api/media/uploads, /api/media/uploads/:id/complete | member / owner |
| GET | /api/media/:id/url | member (avatars: any signed-in user) |
| GET/PUT/DELETE | /api/stickers/library, /search, /packs/:id/install, /:id/favorite, /:id/image | signed-in user |

Responses: `{ success: true, data }` or `{ success: false, error: { code, message, details? } }`.

## Real-time (Phase 2, implemented)
REST for reads and conversation creation; Socket.IO for sending and live updates, with MongoDB as the source of truth. See `docs/SOCKET_EVENTS.md`. Messages carry a client-generated `clientId` so retries never duplicate. Every handler re-checks conversation membership on the server.

## Impact of E2EE on other features (decided now, built in Phase 6)
- **Search**: server-side message search is impossible over ciphertext → client-side local index only; server searches users/groups/metadata.
- **Notifications**: push payloads carry no plaintext; the service worker fetches/decrypts on the device, default preview is generic.
- **AI**: never server-side on E2EE chats; on-device or explicit per-selection consent.
- **Backups**: need a user-held recovery key; losing it means losing history. No silent server escrow.
- **Multi-device**: per-device key bundles; linking requires an authenticated existing device; key-change warnings shown.
- **Moderation**: reports include voluntarily submitted message content; server cannot scan.
- **Status**: E2EE is **not implemented**. The app must not be described as end-to-end encrypted until the audited-protocol integration ships.
