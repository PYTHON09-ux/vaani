# Vaani

MERN messaging app. **Status: Phase 1 (foundation + email OTP auth + sessions/devices).** Messaging starts in Phase 2.

## Run locally
Requirements: Node 20+, MongoDB running locally (or Atlas URI).

```bash
npm install
cp server/.env.example server/.env   # then edit
# generate a secret and paste into OTP_HMAC_SECRET:
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
npm run dev        # API :4000, client :5173
npm test
```

**Without Brevo:** set `DEV_LOG_OTP=true` and leave `BREVO_API_KEY` empty; the code prints in the server console.
**With Brevo:** set `BREVO_API_KEY`, and `BREVO_SENDER_EMAIL` to a sender verified in your Brevo account.

See `docs/ARCHITECTURE.md` and `docs/AUTHENTICATION.md`.

## Phase checklist
- [x] Phase 1 — foundation, OTP auth, sessions, devices, profile, responsive shell
- [ ] Phase 2 — conversations, Socket.IO messaging, presence, receipts
- [ ] Phases 3–7 — groups/media, PWA/push, calls, privacy/E2EE/advanced, production hardening
