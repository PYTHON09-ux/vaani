import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  CLIENT_ORIGIN: z.string().url().default('http://localhost:5173'),
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
  OTP_HMAC_SECRET: z.string().min(32, 'OTP_HMAC_SECRET must be at least 32 characters'),
  BREVO_API_KEY: z.string().default(''),
  BREVO_SENDER_EMAIL: z.string().default(''),
  BREVO_SENDER_NAME: z.string().default('Vaani'),
  OTP_EXPIRY_MINUTES: z.coerce.number().int().min(1).max(15).default(5),
  OTP_LENGTH: z.coerce.number().int().min(6).max(8).default(6),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(30).max(60).default(45),
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  DEV_LOG_OTP: z.enum(['true', 'false']).default('false'),

  // Media storage. `local` is for development only; production must use an S3-compatible bucket.
  STORAGE_DRIVER: z.enum(['local', 's3', 'cloudinary']).default('local'),
  STORAGE_MAX_FILE_MB: z.coerce.number().min(0).default(0), // 0 = no extra cap (Cloudinary defaults to its free-plan 10 MB)
  CLOUDINARY_CLOUD_NAME: z.string().default(''),
  CLOUDINARY_API_KEY: z.string().default(''),
  CLOUDINARY_API_SECRET: z.string().default(''),
  CLOUDINARY_API_BASE: z.string().default('https://api.cloudinary.com'), // overridden only by tests
  STORAGE_LOCAL_DIR: z.string().default('.data/uploads'),
  S3_ENDPOINT: z.string().default(''), // empty = AWS; set for R2/MinIO/etc.
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().default(''),
  S3_ACCESS_KEY_ID: z.string().default(''),
  S3_SECRET_ACCESS_KEY: z.string().default(''),
  S3_FORCE_PATH_STYLE: z.enum(['true', 'false']).default('false'),
  SIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),

  // Calls (WebRTC). STUN is enough for many networks; TURN relays are needed for strict NAT / mobile carriers.
  STUN_URLS: z.string().default('stun:stun.l.google.com:19302'),
  TURN_URLS: z.string().default(''), // comma-separated, e.g. turn:turn.example.com:3478,turns:turn.example.com:5349
  TURN_SECRET: z.string().default(''), // coturn `static-auth-secret` -> short-lived per-user credentials
  TURN_USERNAME: z.string().default(''), // alternative: static credentials from a TURN provider
  TURN_CREDENTIAL: z.string().default(''),
  TURN_TTL_SECONDS: z.coerce.number().int().min(60).default(3600),
  CALL_RING_TIMEOUT_MS: z.coerce.number().int().min(500).default(45_000),
  CALL_DISCONNECT_GRACE_MS: z.coerce.number().int().min(100).default(10_000),

  // Web Push (generate with `npm run vapid -w server`). Without these, push is simply unavailable.
  VAPID_PUBLIC_KEY: z.string().default(''),
  VAPID_PRIVATE_KEY: z.string().default(''),
  VAPID_SUBJECT: z.string().default('mailto:admin@example.com'),
  // Subscriptions are only accepted for known push services (prevents using the server to POST to arbitrary URLs).
  PUSH_ENDPOINT_ALLOWLIST: z.string().default(''), // extra host suffixes, comma-separated

  // Redis powers BullMQ (disappearing-message sweeper). Without it a single-process fallback timer is used.
  REDIS_URL: z.string().default(''),
  SWEEP_INTERVAL_MS: z.coerce.number().int().min(500).default(30_000),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:');
  for (const issue of parsed.error.issues) console.error(` - ${issue.path.join('.')}: ${issue.message}`);
  process.exit(1);
}

const e = parsed.data;
const isProd = e.NODE_ENV === 'production';

if (isProd) {
  if (e.DEV_LOG_OTP === 'true') {
    console.error('DEV_LOG_OTP must not be enabled in production.');
    process.exit(1);
  }
  const s3Ok = e.STORAGE_DRIVER === 's3' && e.S3_BUCKET && e.S3_ACCESS_KEY_ID && e.S3_SECRET_ACCESS_KEY;
  const cldOk = e.STORAGE_DRIVER === 'cloudinary' && e.CLOUDINARY_CLOUD_NAME && e.CLOUDINARY_API_KEY && e.CLOUDINARY_API_SECRET;
  if (!s3Ok && !cldOk) {
    console.error('Production requires STORAGE_DRIVER=s3 (S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY) or STORAGE_DRIVER=cloudinary (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET).');
    process.exit(1);
  }
  if (!e.BREVO_API_KEY || !e.BREVO_SENDER_EMAIL) {
    console.error('BREVO_API_KEY and BREVO_SENDER_EMAIL are required in production.');
    process.exit(1);
  }
}

export const env = { ...e, DEV_LOG_OTP: e.DEV_LOG_OTP === 'true', S3_FORCE_PATH_STYLE: e.S3_FORCE_PATH_STYLE === 'true', isProd };
