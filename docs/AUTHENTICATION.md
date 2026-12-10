# Authentication

Email OTP only (Brevo). No passwords, phone numbers, social login or Aadhaar.

1. `POST /api/auth/otp/request {email}` → creates a challenge (6 digits from `crypto.randomInt`, stored as HMAC-SHA256 keyed by `OTP_HMAC_SECRET` and bound to challenge id + email), emails it, returns `{challengeId, expiresInSeconds, resendAvailableAt}`.
2. `POST /api/auth/otp/verify {challengeId, code}` → atomic attempt counter (max 5), expiry check, timing-safe compare, single-use consume, then find-or-create user and issue a new session cookie.
3. New accounts have `status: pending_profile` until `PATCH /api/users/me/profile` sets the username and display name.

Controls: 5-minute expiry, 5 attempts, 45 s resend cooldown, 6 codes/hour/email, per-IP limiters on request and verify, earlier challenges invalidated on resend, identical error for every verification failure, no OTP in logs or responses.

**Dev-only:** `DEV_LOG_OTP=true` prints the code to the server console when `BREVO_API_KEY` is empty. The server refuses to start with it in production.

**Not yet implemented in Phase 1:** CAPTCHA / risk-based step-up (needs a provider decision), per-device rate limiting beyond IP + email, Redis-backed limiter store, profile photo, email-change / recovery / deletion flows (their email templates exist).
