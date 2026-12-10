import { z } from 'zod';

const RESERVED = new Set(['admin', 'administrator', 'support', 'help', 'vaani', 'root', 'system', 'moderator', 'security', 'official', 'null', 'undefined']);

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .email('Enter a valid email address');

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_]{3,24}$/, 'Use 3–24 letters, numbers or underscores')
  .refine((u) => !RESERVED.has(u), 'That username is reserved');

export const otpRequestBody = z.object({ email: emailSchema }).strict();

export const otpVerifyBody = z
  .object({ challengeId: z.string().length(24), code: z.string().regex(/^\d{6,8}$/, 'Enter the numeric code') })
  .strict();

export const profileBody = z
  .object({
    username: usernameSchema.optional(),
    displayName: z.string().trim().min(1, 'Enter a name').max(50),
    about: z.string().trim().max(140).optional(),
  })
  .strict();

export const usernameQuery = z.object({ username: z.string().trim().toLowerCase().max(40) });
export const objectIdParam = z.object({ id: z.string().length(24).regex(/^[a-f0-9]+$/) });
