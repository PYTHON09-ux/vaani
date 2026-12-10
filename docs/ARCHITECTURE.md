# Vaani — Architecture (Phase 1)

## System
React (Vite) SPA → Express REST API (+ Socket.IO from Phase 2) → MongoDB. Redis (presence, rate limits, BullMQ) and S3-compatible storage arrive in Phases 2–3. Brevo is used only for transactional email.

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

Responses: `{ success: true, data }` or `{ success: false, error: { code, message, details? } }`.

## Socket.IO plan (Phase 2)
Handshake authenticated from the same `vaani_sid` cookie; each user joins `user:<id>`; conversation rooms joined only after a server-side membership check; every event re-authorised on the server.

## Impact of E2EE on other features (decided now, built in Phase 6)
- **Search**: server-side message search is impossible over ciphertext → client-side local index only; server searches users/groups/metadata.
- **Notifications**: push payloads carry no plaintext; the service worker fetches/decrypts on the device, default preview is generic.
- **AI**: never server-side on E2EE chats; on-device or explicit per-selection consent.
- **Backups**: need a user-held recovery key; losing it means losing history. No silent server escrow.
- **Multi-device**: per-device key bundles; linking requires an authenticated existing device; key-change warnings shown.
- **Moderation**: reports include voluntarily submitted message content; server cannot scan.
- **Status**: E2EE is **not implemented**. The app must not be described as end-to-end encrypted until the audited-protocol integration ships.
