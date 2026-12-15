# Deployment: Vercel (frontend) + Railway (API)

## Vercel
- Project root directory: `client`. Build `npm run build`, output `dist` (already in `client/vercel.json`).
- `client/vercel.json` rewrites `/api/*` and `/socket.io/*` to the Railway API and everything else to `index.html`. The browser only ever talks to the Vercel domain, so the session cookie is first-party. Keep the SPA catch-all rewrite last.
- Vercel rewrites cannot proxy WebSocket upgrades, so the built client uses Socket.IO long-polling only (`client/src/services/socket.js`). Dev keeps WebSocket.

## Railway (API) environment
`NODE_ENV=production`, `MONGODB_URI`, `OTP_HMAC_SECRET` (32+ chars), `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `STORAGE_DRIVER=s3` with `S3_*` (see `docs/MEDIA.md`), and:
- `CLIENT_ORIGIN` = your exact Vercel URL, no trailing slash (CORS and the socket Origin check compare against it). Preview URLs and extra domains are rejected.
- `TRUST_PROXY=2` (Railway proxy + Vercel). Without it every user shares one rate-limit bucket and the Devices page shows proxy IPs. Do not set it higher than the real number of proxies.
- Run **one** replica until the Redis Socket.IO adapter lands (Phase 7): long-polling needs sticky routing. `REDIS_URL` is optional and only enables the BullMQ sweeper.

## Optional/extra environment
- Storage: `STORAGE_DRIVER=s3` (R2/S3/Railway Bucket, see `docs/MEDIA.md`) **or** `STORAGE_DRIVER=cloudinary` with `CLOUDINARY_*`. Run `npm run storage:check -w server` once with production values.
- Calls: `TURN_URLS` plus `TURN_SECRET` (or `TURN_USERNAME`/`TURN_CREDENTIAL`) so calls work across mobile networks; see `docs/CALLS.md`. Calls and call state need a single API replica.

## Push notifications and the installable app
- Generate keys once: `npm run vapid -w server`, then set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:you@yourdomain.com`) on Railway. Never commit the private key, and keep the same pair for the life of the app (changing it invalidates every subscription).
- `client/vercel.json` already sets `Cache-Control: no-cache` for `/sw.js` (essential for updates) and long-lived caching for hashed assets. Do not let a CDN cache `/sw.js`.
- Push and install require HTTPS (Vercel provides it).
- On a real phone: install the app, enable notifications in Settings → Notifications, press "Send a test", close the app, have another account message you, and confirm a generic "New message" appears; then switch the preview setting and repeat.

## Smoke test
1. `https://<app>.vercel.app/api/health` returns `{"success":true,...}`.
2. After sign-in, `vaani_sid` is set on the Vercel domain as HttpOnly + Secure.
3. `socket.io/?EIO=4&transport=polling` requests return 200 and the "Connecting…" banner clears.
4. Two accounts exchange a message live.
5. Voice and video call between two devices on different networks (mobile data vs Wi-Fi). If audio never connects, TURN is missing or misconfigured (`/api/calls/ice-servers` should show `relayAvailable: true`).

## If live updates ("Connecting…") fail through the Vercel proxy: direct mode
First check the proxy by hand: open `https://<your-site>/socket.io/?EIO=4&transport=polling` in a browser. A healthy setup shows text starting with `0{"sid":`. A web page, a 502/504, or an error means the `/socket.io/:path*` rewrite in `client/vercel.json` is wrong or the backend is down (check the Railway logs).
If it still fails, connect straight to the backend:
1. In Vercel → Project → Settings → Environment Variables add `VITE_SOCKET_URL` = your Railway address (https, no trailing slash) and **redeploy** (Vite reads it at build time).
2. On Railway make sure `CLIENT_ORIGIN` is exactly your Vercel URL (browsers block the connection otherwise).
The browser then connects straight to the API with real WebSockets. It cannot use the cookie there (the cookie belongs to your Vercel domain), so it fetches a 60-second, single-use ticket through the normal authenticated API (`POST /api/auth/socket-ticket`). The ticket is bound to your session, rejected after first use or expiry, invalidated by sign-out or device removal, and only accepted from a page on `CLIENT_ORIGIN`. Normal API calls still go through the Vercel proxy. While live updates are down the app keeps working in a degraded mode (messages send over HTTP and new ones are fetched every few seconds). If the app ever looks stale after an update, clear the site's data in the browser (this removes the service worker and its caches).

## Later improvement
A custom domain with `app.example.com` + `api.example.com` lets the browser reach the API directly with WebSocket (build with `VITE_SOCKET_TRANSPORT=websocket`) and removes the proxy hop.
