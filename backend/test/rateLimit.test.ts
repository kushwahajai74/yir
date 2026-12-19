import './setup.ts';
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { Request, Response } from 'express';
import { HttpError } from '../src/http.ts';
import { assertPinNotLocked, clearPinFailures, limits, rateLimit, recordPinFailure, resetRateLimits } from '../src/rateLimit.ts';

const req = (ip: string) => ({ ip }) as unknown as Request;
const status = (fn: () => void) => { try { fn(); return 0; } catch (e) { return e instanceof HttpError ? e.status : -1; } };
const defaults = { ...limits };
beforeEach(() => { resetRateLimits(); Object.assign(limits, defaults); });

describe('PIN lockout', () => {
  it('locks after pinPerIpMax failures for that ip+member with 429', () => {
    for (let i = 0; i < limits.pinPerIpMax; i++) { assert.equal(status(() => assertPinNotLocked(req('1.2.3.4'), 'm1')), 0); recordPinFailure(req('1.2.3.4'), 'm1'); }
    assert.equal(status(() => assertPinNotLocked(req('1.2.3.4'), 'm1')), 429);
  });
  it('does not affect another member or another IP', () => {
    for (let i = 0; i < limits.pinPerIpMax; i++) recordPinFailure(req('1.2.3.4'), 'm1');
    assert.equal(status(() => assertPinNotLocked(req('1.2.3.4'), 'm2')), 0);
    assert.equal(status(() => assertPinNotLocked(req('5.6.7.8'), 'm1')), 0);
  });
  it('caps a member across IPs', () => {
    limits.pinPerMemberMax = 3;
    for (let i = 0; i < 3; i++) recordPinFailure(req(`9.9.9.${i}`), 'm1');
    assert.equal(status(() => assertPinNotLocked(req('1.1.1.1'), 'm1')), 429);
    assert.equal(status(() => assertPinNotLocked(req('1.1.1.1'), 'm2')), 0);
  });
  it('clearPinFailures unlocks the ip+member', () => {
    for (let i = 0; i < limits.pinPerIpMax; i++) recordPinFailure(req('1.2.3.4'), 'm1');
    clearPinFailures(req('1.2.3.4'), 'm1');
    assert.equal(status(() => assertPinNotLocked(req('1.2.3.4'), 'm1')), 0);
  });
});

describe('rateLimit middleware', () => {
  it('allows aiMax calls then throws 429', () => {
    const mw = rateLimit('ai');
    let nexts = 0;
    const call = () => mw(req('1.2.3.4'), {} as Response, () => { nexts++; });
    for (let i = 0; i < limits.aiMax; i++) call();
    assert.equal(nexts, limits.aiMax);
    assert.equal(status(call), 429);
    assert.equal(nexts, limits.aiMax);
  });
  it('limits per IP', () => {
    limits.createMax = 1;
    const mw = rateLimit('create');
    mw(req('1.1.1.1'), {} as Response, () => {});
    assert.equal(status(() => mw(req('1.1.1.1'), {} as Response, () => {})), 429);
    assert.equal(status(() => mw(req('2.2.2.2'), {} as Response, () => {})), 0);
  });
});
