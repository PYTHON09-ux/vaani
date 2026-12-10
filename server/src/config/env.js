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
  if (!e.BREVO_API_KEY || !e.BREVO_SENDER_EMAIL) {
    console.error('BREVO_API_KEY and BREVO_SENDER_EMAIL are required in production.');
    process.exit(1);
  }
}

export const env = { ...e, DEV_LOG_OTP: e.DEV_LOG_OTP === 'true', isProd };
