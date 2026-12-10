# Vaani

MERN messaging app. **Status: Phase 2 (one-to-one real-time messaging on top of email-OTP auth).**

## Run locally
Requirements: Node 20+, MongoDB running locally (or Atlas URI).

```bash
npm install
cp server/.env.example server/.env   # then edit
# generate a secret and paste into OTP_HMAC_SECRET:
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
npm run dev        # API :4000, client :5173
npm test
# integration tests (need a MongoDB):
TEST_MONGODB_URI=mongodb://127.0.0.1:27017/vaani_test npm test
```
To try messaging, sign up two accounts in two different browsers (or one normal + one private window), search each other by username, and chat.

**Without Brevo:** set `DEV_LOG_OTP=true` and leave `BREVO_API_KEY` empty; the code prints in the server console.
**With Brevo:** set `BREVO_API_KEY`, and `BREVO_SENDER_EMAIL` to a sender verified in your Brevo account.

See `docs/ARCHITECTURE.md` and `docs/AUTHENTICATION.md`.

## Phase checklist
- [x] Phase 1 — foundation, OTP auth, sessions, devices, profile, responsive shell
- [x] Phase 2 — user search, direct conversations, Socket.IO messaging, delivery/read receipts, typing, presence, reply/edit/delete/react
- [ ] Phases 3–7 — groups/media, PWA/push, calls, privacy/E2EE/advanced, production hardening
