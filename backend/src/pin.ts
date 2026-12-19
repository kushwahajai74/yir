import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

// ponytail: sync scrypt blocks the event loop for a few ms per PIN check. Fine for 2-3 users; move to async scrypt if that grows.
const N = 16384;
const MAX_PIN = 64; // the API accepts 4-12 characters; anything longer is rejected before doing any hashing work

export const isHashed = (stored: string) => stored.startsWith('scrypt$');

/** Stored form: scrypt$<N>$<salt hex>$<hash hex>. A fresh random salt per PIN. */
export function hashPin(pin: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(pin, salt, 32, { N, r: 8, p: 1 });
  return `scrypt$${N}$${salt.toString('hex')}$${hash.toString('hex')}`;
}

/** Constant-time check of a presented PIN against a stored hash. Malformed input is simply "no", never an error. */
export function verifyPin(pin: string, stored: string): boolean {
  const [alg, n, salt, hash] = stored.split('$');
  if (alg !== 'scrypt' || !n || !salt || !hash || pin.length > MAX_PIN) return false;
  try {
    const expected = Buffer.from(hash, 'hex');
    const got = scryptSync(pin, Buffer.from(salt, 'hex'), expected.length, { N: Number(n), r: 8, p: 1 });
    return got.length === expected.length && timingSafeEqual(got, expected);
  } catch {
    return false;
  }
}
