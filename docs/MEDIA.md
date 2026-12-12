# Media, stickers and disappearing messages (Phase 3)

## Upload / download flow
1. `POST /api/media/uploads` with filename, MIME type and size. The server checks membership and send permission, the type allow-list, the extension deny-list and per-kind size limits, creates a `pending` Attachment, and returns a short-lived signed PUT URL.
2. The browser PUTs the bytes **directly to storage** (progress via XHR, cancel via abort). Files never pass through the JSON API or MongoDB.
3. `POST /api/media/uploads/:id/complete`: the server checks the object exists, its size equals what was declared, and its first bytes match the declared type (magic-byte sniffing). On any mismatch the object and record are deleted.
4. The attachment id goes in `message:send { attachmentIds }`. Each attachment can belong to one message, claimed atomically.
5. Download: `GET /api/media/:id/url` (membership checked; non-members get 404) returns a URL valid for `SIGNED_URL_TTL_SECONDS` (default 300). Only image/video/audio are served `inline`; everything else is `attachment`, with `nosniff`.

Limits: image 16 MB, video 64 MB, audio/voice 16 MB, documents/files 50 MB, photos for avatars 5 MB; max 10 attachments per message; voice notes up to 15 min. SVG, HTML and executable extensions are rejected. Unknown MIME types are stored as opaque `application/octet-stream` downloads.

Voice notes are audio attachments with `voice: true`, `durationMs` and a 40-bar `waveform` recorded in the browser.

## Storage drivers
- `STORAGE_DRIVER=local` (development only): files on disk under `STORAGE_LOCAL_DIR`; "signed URLs" are HMAC capability tokens at `/api/media/local/:token`. Production refuses to start with it.
- `STORAGE_DRIVER=s3`: AWS S3, Cloudflare R2, MinIO, etc. Use a **private** bucket. Presigned PUT URLs sign `Content-Type` and `Content-Length`. Set a bucket CORS rule allowing `PUT` and `GET` from `CLIENT_ORIGIN` with headers `Content-Type`.

**Not end-to-end encrypted.** Server-side-encrypted cloud storage is not E2EE. The server and storage provider can read files today. Client-side encryption before upload is part of the E2EE phase.

**Not verified against a real bucket:** the S3 driver's signed URLs are checked offline in tests, but no upload to an actual S3/R2/MinIO bucket has been run. Try one before relying on it.

## Cloudinary (`STORAGE_DRIVER=cloudinary`)
No credit card is required for the free plan, but files are capped (currently 10 MB each for images and raw files, 100 MB for video; paid plans raise this) and there are monthly credits. The app caps every upload at `STORAGE_MAX_FILE_MB` (default 10 for Cloudinary) so users get a clear message instead of a failed upload.
- Everything is stored as `raw` + `authenticated`, so Cloudinary performs no transformations (no credit use for processing) and files are never publicly reachable by URL.
- Uploads go browser to Cloudinary directly using a signed multipart form (`api_key`, `timestamp`, `signature` computed with SHA-1, Cloudinary's default; the API secret never leaves the server).
- Downloads are streamed through the API at `/api/media/proxy/:token` (our expiring signed token, safe headers, Range support). This means download traffic uses your Railway bandwidth, and, behind the Vercel rewrite, Vercel bandwidth.
- On upload completion the server checks size via Cloudinary's Admin API, which has an hourly rate limit on the free plan.
- **Not verified against a real Cloudinary account.** The test suite uses an in-test fake that implements the documented contract. Run `npm run storage:check -w server` with your real credentials; it uploads, verifies, downloads and deletes a test file and prints what failed.

## Not included yet
Virus/malware scanning, image/video thumbnails and transcoding, EXIF stripping, the media gallery screen, and per-user storage quotas.

## Stickers
Two built-in packs (20 stickers) generated as original SVG artwork. Per-user library: installed packs, favorites, recents (24), search by label/keyword. Stickers are sent as standalone messages and rendered through `<img>` from `/api/stickers/:id/image` with a locked-down CSP.

## Disappearing messages
Per-conversation setting (off / 24 h / 7 d / 30 d; admins only in groups). Each new message snapshots its own `expiresAt`; changing the setting never affects existing messages. Expired messages are excluded from every read the moment they expire, then physically deleted (with their files) by the sweeper, which also repairs the conversation preview and unread counts and emits `message:expired`. The sweeper is a BullMQ repeatable job when `REDIS_URL` is set (safe with multiple instances); otherwise an in-process timer (development only). This does not prevent screenshots or copies.

## Groups
Roles `owner > admin > member`, up to 256 members. All rules live in `server/src/services/permissions.js` and are enforced on the server for REST and Socket.IO alike: who can add members, edit info, pin, send (announcement mode), change settings, create invites, remove members and change roles (admins can promote, only the owner can demote; nobody can remove or change the owner). When the owner leaves, ownership passes to the longest-serving admin, else member. Invite links are random 192-bit tokens stored as SHA-256 hashes, shown once, with expiry and revocation.
