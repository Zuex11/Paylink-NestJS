import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/**
 * Passwords and OTPs are stored as "scrypt$salt$hash", never as plain
 * text (US-01). scrypt is built into Node, so no native package is needed.
 */
export function hashPassword(plain: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(plain, salt, 32).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(plain: string, stored: string): boolean {
  const [scheme, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) {
    return false;
  }
  const expected = Buffer.from(hash, 'hex');
  const actual = scryptSync(plain, salt, expected.length);
  // Constant-time compare: the time taken does not reveal how much matched.
  return timingSafeEqual(expected, actual);
}
