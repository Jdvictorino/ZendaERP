import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { passwordPolicyError } from './passwordPolicy.js';

const deriveKey = promisify(scrypt);
const OPTIONS = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const HASH_LENGTH = 32;

export const newPasswordSchema = z.string().superRefine((password, ctx) => {
  const message = passwordPolicyError(password);
  if (message) ctx.addIssue({ code: z.ZodIssueCode.custom, message });
});

export async function hashPassword(password) {
  newPasswordSchema.parse(password);
  const salt = randomBytes(16);
  const key = await deriveKey(password.normalize('NFC'), salt, HASH_LENGTH, OPTIONS);
  return `scrypt-v1$${salt.toString('hex')}$${key.toString('hex')}`;
}

export async function verifyPassword(password, hash) {
  if (/^\$2[aby]\$/.test(hash)) return bcrypt.compare(password, hash);

  const match = /^scrypt-v1\$([0-9a-f]{32})\$([0-9a-f]{64})$/.exec(hash);
  if (!match) return false;

  const [, salt, key] = match;
  const actual = await deriveKey(password.normalize('NFC'), Buffer.from(salt, 'hex'), HASH_LENGTH, OPTIONS);
  return timingSafeEqual(actual, Buffer.from(key, 'hex'));
}
