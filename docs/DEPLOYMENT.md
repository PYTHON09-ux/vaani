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

## Smoke test
1. `https://<app>.vercel.app/api/health` returns `{"success":true,...}`.
2. After sign-in, `vaani_sid` is set on the Vercel domain as HttpOnly + Secure.
3. `socket.io/?EIO=4&transport=polling` requests return 200 and the "Connecting…" banner clears.
4. Two accounts exchange a message live.

## Later improvement
A custom domain with `app.example.com` + `api.example.com` lets the browser reach the API directly with WebSocket (build with `VITE_SOCKET_TRANSPORT=websocket`) and removes the proxy hop.
