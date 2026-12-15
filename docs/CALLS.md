# Voice and video calls (1:1)

**Implemented:** one-to-one voice and video calls over WebRTC with Socket.IO signaling. Incoming-call screen with ringtone and vibration, outgoing screen, accept/decline, mute, camera on/off, switch camera (touch devices), picture-in-picture (where supported), call duration, connection-quality indicator, ICE restart after network drops, ring timeout (45 s), busy handling, multi-device ringing (answering on one stops the rest), call history page, and call entries in the chat ("Missed voice call", "Video call · 2:31").

**Not implemented:** group calls (planned: LiveKit or another SFU, never a peer-to-peer mesh), screen sharing, speaker/output-device selection UI, call waiting, and ringing while the app is closed (see limits).

## Call screens
- **Full-screen call:** blurred-avatar gradient background, large avatar with soft rings while ringing, name and live timer, a control bar (mute, camera, flip camera on touch devices, speaker/output picker where the browser supports choosing one, pop-out picture-in-picture, message) and a large red End button. On video calls the controls fade after a few seconds of no interaction; tap or move to bring them back; tap your own thumbnail to swap big and small video.
- **Minimise and keep using the app:** the chevron (or Esc) minimises the call. On desktop and tablets it becomes a small floating window you can drag anywhere (it snaps to the nearest side and remembers its position); video calls show the other person's video in it. On phones it becomes a green "Tap to return to call" bar at the top. The call audio never stops when you minimise or expand, and chatting, searching and the calls list all work normally. The Message button minimises the call and opens that person's chat.
- **Incoming calls:** full-screen with Accept/Decline on phones; on desktop a compact card in the corner that doesn't block what you are doing.
- **Icons** are vector line icons (Feather, MIT; see `NOTICE`), not emoji.

## Sounds
Generated with the Web Audio API (no audio files, nothing copied from other apps): a short, soft four-note melody loops for an incoming call; the caller hears a quiet, low "ringback" tone while the other phone rings (the pre-connect screen); brief cues play when the call connects and ends. All notes, levels and timing are plain data in `client/src/features/calls/sounds.js` (`PATTERNS`), so they are easy to retune. Browsers can block sound until the page has had a tap or click, so an incoming call that arrives in a tab you have never interacted with may be silent; the visual call card still appears.

## How it works
`call:invite` creates the call and rings the callee's connected devices. On `call:accept` the caller creates the offer; offers, answers and ICE candidates travel as `call:signal` events that the server relays **only between the two participants** of a live call (it never takes the callee, caller or identity from the client). Audio/video flow peer-to-peer, or through your TURN server when a direct path is impossible. The server tracks only call state, never media.

## TURN is not optional in practice
STUN alone works on many home networks but fails on many mobile carriers and office networks. Configure TURN before relying on calls:
- **Self-hosted coturn:** set `use-auth-secret` and `static-auth-secret=<TURN_SECRET>` in `turnserver.conf`; set `TURN_URLS=turn:turn.yourdomain.com:3478,turns:turn.yourdomain.com:5349` and the same `TURN_SECRET` on the API. The API mints per-user credentials that expire after `TURN_TTL_SECONDS`.
- **Hosted TURN provider:** set `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` from the provider.
`GET /api/calls/ice-servers` returns `relayAvailable` so you can verify the setup. Never reuse the TURN secret for anything else.

## Limits you should know
- **Incoming calls ring in-app while Vaani is open.** If it is closed, the callee is rung by a push notification only if they enabled call notifications (see `docs/PWA.md`); otherwise the caller is told they are offline and the call is logged as missed. Push-rung calls are best effort: a web notification cannot ring continuously or take over the lock screen, and the callee must tap to open the app and answer.
- Behind the Vercel proxy, signaling uses long-polling, which adds a little setup latency. Media does not go through Vercel.
- Call state lives in API process memory: run one API instance until Redis-backed state lands (Phase 7). A deploy or restart drops active calls.
- WebRTC encrypts media between the peers (DTLS-SRTP, relays only see ciphertext), but the keys are negotiated through signaling that our server relays and does not authenticate with identity keys. Until the E2EE phase binds call fingerprints to user identity keys, a malicious server could in principle intercept a call. Do not describe calls as end-to-end verified.

## What is tested
Server signaling (authorization, busy, offline, timeout, decline, cancel, multi-device, grace period, history, TURN credentials) and the real client state machine over real sockets, using a fake browser media engine. **No real browser-to-browser audio/video has been tested.** Test two real devices on different networks (mobile data vs Wi-Fi) before launch.
