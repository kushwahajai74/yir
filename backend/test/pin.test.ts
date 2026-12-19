import './setup.ts';
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { clearVerifiedPins, hashPin, isHashed, verifyPin, verifyPinCached } from '../src/pin.ts';

describe('pin', () => {
  const h = hashPin('1234');
  it('uses scrypt$N$salt$hash format', () => {
    assert.match(h, /^scrypt\$16384\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    assert.ok(isHashed(h));
    assert.ok(!isHashed('1234'));
  });
  it('uses a different salt each time', () => assert.notEqual(hashPin('1234'), h));
  it('verifies right and wrong PINs', () => {
    assert.equal(verifyPin('1234', h), true);
    assert.equal(verifyPin('1235', h), false);
  });
  it('returns false (no throw) for malformed stored values', () => {
    for (const s of ['', '1234', 'scrypt$', 'scrypt$16384$zz$', 'bcrypt$1$a$b', 'scrypt$notanumber$abcd$abcd', 'scrypt$3$abcd$abcd'])
      assert.equal(verifyPin('1234', s), false, s);
  });
  it('rejects an over-long PIN', () => assert.equal(verifyPin('1'.repeat(65), h), false));
});

describe('verifyPinCached', () => {
  beforeEach(() => clearVerifiedPins());
  const stored = hashPin('1234');

  it('accepts the right PIN and rejects a wrong one', () => {
    assert.equal(verifyPinCached('m1', '1234', stored), true);
    assert.equal(verifyPinCached('m1', '9999', stored), false);
  });
  it('a repeat check of a correct PIN skips scrypt (much faster than the first)', () => {
    let t = performance.now(); verifyPinCached('m1', '1234', stored); const first = performance.now() - t;
    t = performance.now(); verifyPinCached('m1', '1234', stored); const second = performance.now() - t;
    assert.ok(second < first / 5, `first ${first.toFixed(1)} ms, second ${second.toFixed(2)} ms`);
  });
  it('a wrong PIN is never accepted, even right after the correct one was cached', () => {
    assert.equal(verifyPinCached('m1', '1234', stored), true);
    for (let i = 0; i < 3; i++) assert.equal(verifyPinCached('m1', '1235', stored), false);
  });
  it('is keyed per member and per stored hash: another member or a changed PIN gets no free pass', () => {
    assert.equal(verifyPinCached('m1', '1234', stored), true);
    assert.equal(verifyPinCached('m2', '1234', hashPin('5678')), false);
    assert.equal(verifyPinCached('m1', '1234', hashPin('4321')), false); // same member, PIN since changed
  });
  it('malformed stored values stay false without throwing', () => {
    assert.equal(verifyPinCached('m1', '1234', 'plain'), false);
  });
});
