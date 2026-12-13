# Vaani

MERN messaging app. **Status: Phases 1–5 (messaging, groups, media, installable app, push notifications, offline sending, 1:1 voice/video calls). Group calls and E2EE are NOT done.**

## Run locally
Requirements: Node 20+, MongoDB running locally (or Atlas URI). Redis is optional in development (enables the BullMQ sweeper) and recommended in production.

> **Upgrading from Phase 2:** the message schema changed (per-recipient receipts, attachments, system messages). Drop any Phase 2 development database before running Phase 3; there is no migration because nothing was deployed.

```bash
npm install
cp server/.env.example server/.env   # then edit
# generate a secret and paste into OTP_HMAC_SECRET:
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
npm run dev        # API :4000, client :5173
npm test
# integration + client-contract tests (need a MongoDB; add Redis to also test BullMQ):
TEST_MONGODB_URI=mongodb://127.0.0.1:27017/vaani_test TEST_REDIS_URL=redis://127.0.0.1:6379 npm test
```
To try messaging, sign up two accounts in two different browsers (or one normal + one private window), search each other by username, and chat.

**Without Brevo:** set `DEV_LOG_OTP=true` and leave `BREVO_API_KEY` empty; the code prints in the server console.
**With Brevo:** set `BREVO_API_KEY`, and `BREVO_SENDER_EMAIL` to a sender verified in your Brevo account.

See `docs/ARCHITECTURE.md` and `docs/AUTHENTICATION.md`.

## Phase checklist
- [x] Phase 1 — foundation, OTP auth, sessions, devices, profile, responsive shell
- [x] Phase 2 — user search, direct conversations, Socket.IO messaging, delivery/read receipts, typing, presence, reply/edit/delete/react
- [x] Phase 3 — groups & roles, invite links, images/video/files/voice notes (S3-compatible storage), stickers & emoji, pinning, disappearing messages, profile/group photos
- [x] Phase 4 — installable PWA, Web Push (privacy-preserving payloads), notification settings and mute, offline drafts and persistent send queue; see `docs/PWA.md` for limits
- [x] Phase 5 (1:1) — WebRTC voice/video calls with Socket.IO signaling, TURN support, history; group calls not built (see `docs/CALLS.md`)
- [ ] Phase 6 — privacy settings, **E2EE (pending a library decision, see `docs/ENCRYPTION.md`)**, passkeys, reminders, polls, AI
- [ ] Phase 7 — production hardening

Deploying to Vercel + Railway: see `docs/DEPLOYMENT.md`. See `docs/MEDIA.md` for storage setup (S3 CORS), limits and what is not included yet. Opening an invite link while signed out sends you to sign-in and then to the chat list; open the link again afterwards.
