import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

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

// A PIN that was just verified is remembered for a minute, so the ~28 ms scrypt check is not repeated on every request of a page load.
// The key is a SHA-256 of member + stored hash + PIN (never the PIN itself) and only ever records successes, so a wrong PIN still pays full price
// and is still counted by the lockout; changing a member's PIN changes the stored hash and therefore the key.
const VERIFIED_TTL_MS = 60_000;
const verified = new Map<string, number>();

export function verifyPinCached(memberId: string, pin: string, stored: string): boolean {
  const now = Date.now();
  const key = createHash('sha256').update(`${memberId}\0${stored}\0${pin}`).digest('hex');
  if ((verified.get(key) ?? 0) > now) return true;
  if (!verifyPin(pin, stored)) return false;
  if (verified.size > 1000) for (const [k, exp] of verified) if (exp <= now) verified.delete(k);
  verified.set(key, now + VERIFIED_TTL_MS);
  return true;
}

export const clearVerifiedPins = () => verified.clear(); // for tests
