import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import webpush from 'web-push';

// Uses the real web-push library with a browser-shaped subscription (as produced by PushSubscription.toJSON()),
// without sending anything, to confirm our field mapping and VAPID setup produce a valid encrypted request.
test('a browser-shaped subscription yields an encrypted, VAPID-signed push request that hides the payload', () => {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
  const vapid = webpush.generateVAPIDKeys();
  const payload = JSON.stringify({ v: 1, kind: 'message', conversationId: 'c', messageId: 'm' });
  const d = webpush.generateRequestDetails(sub, payload, { TTL: 60, urgency: 'high', vapidDetails: { subject: 'mailto:ops@example.com', publicKey: vapid.publicKey, privateKey: vapid.privateKey } });
  assert.equal(d.endpoint, sub.endpoint);
  assert.match(d.headers.Authorization, /^vapid t=.+, k=.+/);
  assert.equal(d.headers['Content-Encoding'], 'aes128gcm');
  assert.equal(d.headers.TTL, 60);
  assert.equal(d.headers.Urgency, 'high');
  assert.ok(Buffer.isBuffer(d.body) && !d.body.includes('conversationId'), 'the body is ciphertext');
});
