import './setup.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findLeaks, privateOnlyTerms } from '../src/privacy.ts';

const terms = privateOnlyTerms(
  ['Starting two weeks of medical leave on the 12th for a surgery.', 'Annual bonus landed at 12% of base.'],
  ['Back from leave. Energy is low but the migration kept moving.'],
);

describe('privacy guard', () => {
  it('detects a paraphrased private bigram', () => assert.ok(findLeaks('he was on medical leave', terms).includes('medical leave')));
  it('flags sensitive single words that are private-only', () => assert.ok(findLeaks('after the surgery', terms).includes('surgery')));
  it('folds plurals both ways', () => {
    assert.ok(findLeaks('the bonuses were smaller', terms).includes('bonus'));
    assert.ok(findLeaks('a bonus', terms).includes('bonus'));
  });
  it('does not flag wording that is also public', () => assert.deepEqual(findLeaks('Back from leave, energy was low', terms), []));
  it('does not treat a sensitive word as private-only when public text has it', () =>
    assert.equal(privateOnlyTerms(['surgery planned'], ['surgery was discussed']).has('surgery'), false));
  it('returns [] for clean text', () => assert.deepEqual(findLeaks('She mentored a junior engineer', terms), []));
  it('ignores non-sensitive single words that are private-only', () => assert.equal(terms.has('weeks'), false));
});
