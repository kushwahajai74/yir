import type { NextFunction, Request, Response } from 'express';
import { HttpError } from './http.js';

// ponytail: in-memory fixed windows, per process. Fine for one server and 2-3 users; a restart clears them.
// Upgrade path if it ever runs on several processes: a shared store (e.g. SQLite table or Redis).

/** Mutable so tests can tighten or loosen them; production uses the defaults. */
export const limits = {
  aiMax: 30, aiWindowMs: 10 * 60_000, // analyze / chat / plan / story calls per IP
  createMax: 10, createWindowMs: 60 * 60_000, // new workspaces and demo seeds per IP
  pinPerIpMax: 10, pinPerIpWindowMs: 10 * 60_000, // wrong PINs per IP and member
  pinPerMemberMax: 30, pinPerMemberWindowMs: 60 * 60_000, // wrong PINs per member from anywhere
};

type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();

function bump(key: string, windowMs: number): number {
  const now = Date.now();
  if (buckets.size > 5000) for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) { buckets.set(key, { count: 1, resetAt: now + windowMs }); return 1; }
  return ++b.count;
}
function count(key: string): { n: number; waitMin: number } {
  const b = buckets.get(key);
  return b && b.resetAt > Date.now() ? { n: b.count, waitMin: Math.ceil((b.resetAt - Date.now()) / 60_000) } : { n: 0, waitMin: 0 };
}

export const resetRateLimits = () => buckets.clear();
const ipOf = (req: Request) => req.ip ?? 'unknown';

/** Express middleware: at most `max` requests per IP per window for this named group. */
export const rateLimit = (name: 'ai' | 'create') => (req: Request, _res: Response, next: NextFunction) => {
  const [max, windowMs] = name === 'ai' ? [limits.aiMax, limits.aiWindowMs] : [limits.createMax, limits.createWindowMs];
  if (bump(`${name}:${ipOf(req)}`, windowMs) > max) {
    throw new HttpError(429, name === 'ai' ? 'Too many AI requests from this address. Wait a few minutes and try again.' : 'Too many workspaces created from this address. Try again later.');
  }
  next();
};

// ---- PIN guessing ----
const ipKey = (req: Request, memberId: string) => `pin-ip:${ipOf(req)}:${memberId}`;
const memberKey = (memberId: string) => `pin-member:${memberId}`;

/** Call before checking a presented PIN: refuses while this address (or the member overall) has too many wrong guesses. */
export function assertPinNotLocked(req: Request, memberId: string) {
  const a = count(ipKey(req, memberId));
  const b = count(memberKey(memberId));
  if (a.n >= limits.pinPerIpMax || b.n >= limits.pinPerMemberMax) {
    throw new HttpError(429, `Too many wrong PINs. Try again in ${Math.max(a.waitMin, b.waitMin, 1)} minute(s).`);
  }
}
export function recordPinFailure(req: Request, memberId: string) {
  bump(ipKey(req, memberId), limits.pinPerIpWindowMs);
  bump(memberKey(memberId), limits.pinPerMemberWindowMs);
}
export function clearPinFailures(req: Request, memberId: string) {
  buckets.delete(ipKey(req, memberId));
}
