# Installable app, push notifications and offline sending (Phase 4)

## Installable app
`client/public/manifest.webmanifest` (standalone display, icons incl. maskable, shortcuts), icons in `client/public/icons`, an offline page, and a service worker (`client/sw/service-worker.js`, emitted as `/sw.js` with a per-build id so every deploy is detected as an update). The app shows an install banner when the browser offers installation (snoozable for 14 days), an Install button in Settings, and iPhone/iPad instructions (Share → Add to Home Screen). When a new version is ready a banner offers "Update now"; the new worker never takes over until the user agrees (so it cannot interrupt a call or typing).
The worker is registered only in production builds, so development is never confused by stale caches.

## What is cached (and what deliberately is not)
- Cached: the app shell (HTML, hashed JS/CSS assets, icons, manifest, offline page), so the app opens with no network.
- **Never cached:** `/api/*`, `/socket.io/*`, signed media URLs, message history. Chats are private and often shared-device data, so reading old messages offline is a deliberate non-feature. If you want it later it should be an opt-in "keep recent messages on this device" setting with encryption at rest.

## Offline sending
Every message is shown immediately, written to IndexedDB, and sent through a persistent queue (`features/chat/outbox.js`):
- Offline messages show "Waiting for connection" and survive closing the tab or restarting the browser; they are restored and sent on next launch.
- Order is preserved. Transient failures (offline, timeout, 5xx, rate limit) retry with backoff (1 s → 45 s) and immediately when the socket reconnects, the browser fires `online`, or the tab becomes visible. If the socket is down but the network is up, the queue sends over HTTP (`POST /api/conversations/:id/messages`).
- Retries are safe: each message has a client-generated `clientId` and the server de-duplicates, so a lost acknowledgement never produces a duplicate.
- Permanent failures (e.g. you were removed from the group) are marked "Not sent" with Retry and are not retried forever.
- Drafts are saved per user and chat as you type and restored when you come back.
- **Sign-out wipes** drafts, the queue and this browser's push subscription. Queued messages are stored unencrypted in IndexedDB until delivered (browser storage is not secure against someone with access to the profile).
**Not implemented:** Background Sync, so queued messages send only while Vaani is open; and attaching files while offline (uploads need a connection; a message whose files are already uploaded can queue).

## Push notifications
**Privacy design.** A push payload contains only ids (`kind`, conversation, message or call id), never names or text, so nothing readable passes through Google, Apple or Mozilla. The service worker asks `GET /api/notifications/preview` (authenticated by the user's own session cookie) what it may show, and the server applies the recipient's preview setting: *generic* (default: "New message"), *sender only*, *full*, or *no details*. If the request fails the worker falls back to the generic text. Deleted, expired or no-longer-visible items and non-members get `show: false` and nothing is displayed.
**What triggers a push:** a new message or @mention for a user with **no live connection**, a ringing call, and a missed call. Suppressed by: master switch, per-type switches (messages, groups, calls), per-conversation mute (8 h / 1 week / always), and by the app being open and visible. A mention overrides the "groups" switch but not mute or the master switch.
**Subscriptions.** Created after an explicit click (permission prompt), bound to the sign-in session, removed on sign-out or when a device is revoked, pruned when the push service reports 404/410, and dropped after 5 consecutive failures. The same browser used by a different account transfers to that account. Only known push services are accepted (FCM, Mozilla, Apple, Windows; extend with `PUSH_ENDPOINT_ALLOWLIST`) so the server can't be made to POST to arbitrary URLs.
**Setup:** `npm run vapid -w server`, put the three `VAPID_*` values in the API environment. Push needs HTTPS (Vercel provides it) and a verified-looking `VAPID_SUBJECT` (`mailto:` or `https:`).

## Incoming calls from a notification
If the callee has no open Vaani but has call notifications enabled, the call rings by push (sticky notification with Answer/Decline; Decline works without opening the app). Tapping Answer opens Vaani; the ringing call is replayed on connect and the in-app answer screen appears (the browser requires a tap before granting the microphone, so a call cannot be answered fully automatically). The caller keeps ringing for up to 45 s. **This is not a native call experience:** a web notification cannot play a continuous ringtone or take over the lock screen, and delivery depends on the browser and OS (battery optimisation, Do Not Disturb, and background limits can delay or drop it). Treat push-rung calls as best effort.

## Platform notes (verify on your own devices)
- Android Chrome/Edge/Firefox: push works in the browser and as an installed app.
- iOS/iPadOS: as I understand Apple's documentation, web push works only for a site added to the Home Screen (iOS 16.4+), not from a regular Safari tab. The Notifications page tells iPhone users to install first. I could not test on iOS.
- Desktop browsers: works while the browser is running; whether it runs in the background depends on the browser setting.

## What was tested
Server push logic with a mock push service (payload contents, settings, mute, mentions, pruning, shared devices, sign-out cleanup, call ringing and replay, missed calls, preview authorisation), the web-push library's request encryption, the real service worker file in a sandbox (install/activate/update, navigation fallback, no caching of private traffic, push display and fallbacks, call actions, click handling, resubscription), and the real client queue and storage layers against the real server. **Not tested:** a real browser or phone receiving a push from FCM/APNs/Mozilla, the install prompt, and real offline behaviour in a browser. Run the checklist in `docs/DEPLOYMENT.md` on real devices.
