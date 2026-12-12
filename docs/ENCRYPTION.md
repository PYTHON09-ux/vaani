# End-to-end encryption: architecture and decisions (NOT IMPLEMENTED)

**Status: pending. Vaani is not end-to-end encrypted.** Messages are stored in plaintext in MongoDB, media is readable by the storage provider, and the UI, marketing and privacy notice must not claim otherwise until this ships and is reviewed.

## The blocking decision: which audited protocol library?
We must not invent cryptography. Researching options turned up a real problem for a browser/PWA app:
- `signalapp/libsignal-protocol-javascript` (the browser Signal library) is **deprecated**: its README says it is no longer used or maintained and recommends the TypeScript interface of `libsignal-client`. I could not confirm an official, maintained browser/WebAssembly build of libsignal; that interface appears aimed at Node/Electron. Third-party forks and ports exist but are unaudited or research-only. Verify this yourself before choosing.
- Candidates to evaluate (not verified here): **MLS (RFC 9420)** via a maintained WASM implementation, which also fits groups well; **Olm/Megolm or vodozemac** (Matrix) with JS/WASM bindings; a commercial or vendor-audited SDK.
**Decision needed from you:** choose the library and accept its trade-offs. I will not ship a hand-rolled protocol or an unreviewed fork as "secure messaging".

## Design (independent of the library)
- **Keys:** each device generates its identity key pair and prekeys locally; private keys never leave the device (stored non-extractable in IndexedDB where possible). The server stores only public key bundles (`UserKeyBundle`, `DeviceKey`).
- **Messages:** the client encrypts and sends an envelope (`ciphertext`, protocol version, sender device, per-recipient-device wrappers). The server stores and relays ciphertext, never plaintext. Conversations carry `encryption: 'none' | 'e2ee'`; old chats stay plaintext and are labelled so.
- **Groups:** use the protocol's group mechanism (MLS group state, or sender keys). Membership changes (add/remove/leave) must rotate keys so removed members cannot read new messages.
- **Multi-device:** every device is a separate cryptographic endpoint. Linking a new device requires approval from an existing device (QR/code); new or changed device keys trigger visible "security code changed" notices.
- **Media:** the client encrypts each file with a random AES-256-GCM key before upload; the key and a hash travel inside the encrypted message. Storage holds opaque blobs. With Cloudinary these are `raw` files, so its free-plan 10 MB cap applies to all media, and no server-side previews or transcoding are possible.
- **Backup/recovery:** a user-held recovery key (generated phrase or passphrase stretched with Argon2id) encrypts key and history backups. Lose it and history is unrecoverable; there is no silent server escrow.
- **Calls:** media is already DTLS-SRTP between peers. To make it end-to-end authenticated, sign each call's DTLS fingerprints with the device identity key and verify them on the other side.

## What changes in the features already built
| Feature | Impact |
|---|---|
| Conversation list preview, pins banner, reply previews | Server must stop storing/returning text previews for E2EE chats (use "New message"); clients render from decrypted local data. |
| Edit | The client sends a new ciphertext; the server cannot validate content. |
| Search | Impossible server-side; replaced by a local index on each device. Username/group-name search is unaffected. |
| Notifications (Phase 4) | Payloads carry no plaintext; the service worker shows a generic notice or decrypts locally. |
| Disappearing messages | Server still deletes ciphertext at expiry; clients also purge local plaintext. Cannot stop screenshots. |
| Read receipts, typing, presence, group membership, sizes, timing | **Not hidden.** E2EE protects content, not metadata. |
| Stickers, reactions, system events | Plaintext metadata unless we later encrypt reactions. |
| AI features (Phase 6) | Never on the server for E2EE chats; on-device or explicit per-selection consent. |
| Moderation/reports | The server cannot read content; reports include message content the reporting user chooses to disclose. |
| Shared/public computers | Decrypted data on a device is at risk; provide "this is a public device" mode that stores nothing. |

## Milestones and exit criteria
1. Pick and prototype the library (key generation, 1:1 session, encrypt/decrypt round trip, tests with known vectors).
2. Key directory API, device linking, safety-number UI, key-change warnings.
3. 1:1 E2EE messages, then media, then groups, then backup/recovery, then call fingerprint binding.
4. Independent security review before the UI says "end-to-end encrypted".
