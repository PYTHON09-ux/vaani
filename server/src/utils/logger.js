// Minimal structured logger. Never pass OTPs, tokens, or cookies to it.
const SENSITIVE = /(otp|code|token|secret|password|cookie|authorization|api[-_]?key)/i;

function scrub(meta) {
  if (!meta || typeof meta !== 'object') return meta;
  const out = {};
  for (const [k, v] of Object.entries(meta)) out[k] = SENSITIVE.test(k) ? '[redacted]' : v;
  return out;
}

function log(level, msg, meta) {
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...scrub(meta) });
  (level === 'error' ? console.error : console.log)(line);
}

export const logger = {
  info: (m, meta) => log('info', m, meta),
  warn: (m, meta) => log('warn', m, meta),
  error: (m, meta) => log('error', m, meta),
};
