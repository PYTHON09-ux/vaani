import rateLimit from 'express-rate-limit';

const make = (windowMs, limit, code, message) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ success: false, error: { code, message } }),
  });

// In-memory stores are per-process. Swap in a Redis store when we scale out (Phase 2+).
export const apiLimiter = make(60_000, 300, 'RATE_LIMITED', 'Too many requests. Slow down.');
export const otpRequestLimiter = make(15 * 60_000, 10, 'RATE_LIMITED', 'Too many code requests from this network. Try again later.');
export const otpVerifyLimiter = make(15 * 60_000, 30, 'RATE_LIMITED', 'Too many attempts from this network. Try again later.');
