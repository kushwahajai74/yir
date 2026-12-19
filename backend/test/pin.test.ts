import './setup.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hashPin, isHashed, verifyPin } from '../src/pin.ts';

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
