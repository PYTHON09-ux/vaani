import test from 'node:test';
import assert from 'node:assert/strict';

process.env.MONGODB_URI = 'mongodb://localhost/test';
process.env.OTP_HMAC_SECRET = 'x'.repeat(48);
process.env.NODE_ENV = 'test';

const { generateOtp, hashOtp, safeEqualHex } = await import('../src/services/otp.service.js');
const { emailSchema, usernameSchema, otpVerifyBody } = await import('../src/validators.js');
const { parseUserAgent } = await import('../src/utils/userAgent.js');

test('OTP is numeric with the configured length, including leading zeros', () => {
  for (let i = 0; i < 200; i++) assert.match(generateOtp(), /^\d{6}$/);
});

test('OTP hash is keyed and bound to challenge + email', () => {
  const base = { challengeId: 'a'.repeat(24), email: 'a@b.com', code: '123456' };
  const h = hashOtp(base);
  assert.ok(safeEqualHex(h, hashOtp(base)));
  assert.ok(!safeEqualHex(h, hashOtp({ ...base, code: '123457' })));
  assert.ok(!safeEqualHex(h, hashOtp({ ...base, email: 'c@d.com' })));
  assert.ok(!safeEqualHex(h, hashOtp({ ...base, challengeId: 'b'.repeat(24) })));
  assert.ok(!h.includes('123456'));
});

test('validators normalise and reject bad input', () => {
  assert.equal(emailSchema.parse('  Ravi@Example.COM '), 'ravi@example.com');
  assert.throws(() => emailSchema.parse('nope'));
  assert.equal(usernameSchema.parse('Ravi_01'), 'ravi_01');
  assert.throws(() => usernameSchema.parse('ab'));
  assert.throws(() => usernameSchema.parse('admin'));
  assert.throws(() => otpVerifyBody.parse({ challengeId: 'a'.repeat(24), code: '12ab56' }));
  assert.throws(() => otpVerifyBody.parse({ challengeId: { $ne: 1 }, code: '123456' }));
});

test('user agent parsing yields a readable label', () => {
  const ua = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36';
  assert.equal(parseUserAgent(ua).label, 'Chrome on Android');
});
