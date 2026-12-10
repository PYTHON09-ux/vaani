import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { renderOtpEmail } from '../templates/otp.template.js';
import { renderNewDeviceEmail } from '../templates/security-notification.template.js';

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';

// Uses Brevo's REST API directly (official, stable, no SDK version churn).
async function sendEmail({ to, subject, html, text }) {
  if (!env.BREVO_API_KEY) {
    // Only reachable outside production (env.js enforces the key in production).
    logger.warn('Brevo is not configured; email not sent', { subject });
    return { skipped: true };
  }
  const res = await fetch(BREVO_URL, {
    method: 'POST',
    headers: { 'api-key': env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: { email: env.BREVO_SENDER_EMAIL, name: env.BREVO_SENDER_NAME },
      to: [{ email: to }],
      subject,
      htmlContent: html,
      textContent: text,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Brevo responded with HTTP ${res.status}`);
  return { skipped: false };
}

export async function sendOtpEmail({ to, code, purpose }) {
  // Explicit, dev-only escape hatch so you can sign in locally without a Brevo account.
  if (env.DEV_LOG_OTP && !env.BREVO_API_KEY) console.warn(`[DEV_LOG_OTP] ${purpose} code for ${to}: ${code}`);
  const { subject, html, text } = renderOtpEmail({ code, purpose, expiryMinutes: env.OTP_EXPIRY_MINUTES });
  return sendEmail({ to, subject, html, text });
}

export async function sendNewDeviceEmail({ to, deviceLabel, ip, when }) {
  const { subject, html, text } = renderNewDeviceEmail({ deviceLabel, ip, when });
  return sendEmail({ to, subject, html, text });
}
