import './setup.ts';
process.env.NODE_ENV = 'production';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const { app } = await import('../src/app.ts');
const { limits } = await import('../src/rateLimit.ts');
limits.createMax = 1e6;

const dist = path.resolve(import.meta.dirname, '../../frontend/dist');
const hasDist = fs.existsSync(path.join(dist, 'index.html'));
const assetsDir = path.join(dist, 'assets');
const asset = hasDist && fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir).find((f) => /\.(js|css)$/.test(f)) : undefined;

let server: ReturnType<typeof app.listen>;
let base = '';
before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.close(); server.closeAllConnections(); });

describe('API over HTTP', () => {
  it('every response carries the security headers (CSP, no framing, no sniffing, no referrer)', async () => {
    for (const p of ['/api/health', '/api/nope', '/']) {
      const h = (await fetch(`${base}${p}`)).headers;
      assert.match(h.get('content-security-policy') ?? '', /default-src 'self'.*script-src 'self'.*frame-ancestors 'none'.*object-src 'none'/, p);
      assert.equal(h.get('x-frame-options'), 'DENY', p);
      if (p.startsWith('/api')) assert.equal(h.get('cache-control'), 'no-store', p);
      assert.equal(h.get('x-content-type-options'), 'nosniff', p);
      assert.equal(h.get('referrer-policy'), 'no-referrer', p);
      assert.ok(h.get('permissions-policy'), p);
    }
  });
  it('HSTS is sent only when the request came in over HTTPS (behind the proxy)', async () => {
    assert.equal((await fetch(`${base}/api/health`)).headers.get('strict-transport-security'), null);
  });
  it('/api/health returns JSON and hides x-powered-by', async () => {
    const r = await fetch(`${base}/api/health`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('x-powered-by'), null);
    assert.equal((await r.json()).status, 'ok');
  });
  it('unknown /api route is JSON 404', async () => {
    const r = await fetch(`${base}/api/nope`);
    assert.equal(r.status, 404);
    assert.match(r.headers.get('content-type') ?? '', /json/);
    assert.deepEqual(await r.json(), { error: 'Not found' });
  });
  it('unknown POST does not return index.html', async () => {
    const r = await fetch(`${base}/nothing-here`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
    assert.equal(r.status, 404);
    assert.doesNotMatch(await r.text(), /<div id="root"/);
  });
  it('rejects invalid seed type with 400', async () => {
    const r = await fetch(`${base}/api/workspaces/seed`, { method: 'POST', body: JSON.stringify({ type: 'x' }), headers: { 'content-type': 'application/json' } });
    assert.equal(r.status, 400);
  });
  it('seeded member view needs the right PIN and returns the member\'s entries', async () => {
    const seed = await fetch(`${base}/api/workspaces/seed`, { method: 'POST', body: JSON.stringify({ type: 'personal' }), headers: { 'content-type': 'application/json' } });
    assert.equal(seed.status, 201);
    const { workspace, members } = await seed.json();
    const url = `${base}/api/workspaces/${workspace.id}/members/${members[0].id}`;
    assert.equal((await fetch(url, { headers: { 'x-member-pin': '0000' } })).status, 403);
    const ok = await fetch(url, { headers: { 'x-member-pin': members[0].pin } });
    assert.equal(ok.status, 200);
    assert.ok((await ok.json()).entries.length > 10);
  });
});

describe('static frontend (production)', () => {
  it('/assets/<hashed> is immutable-cached', { skip: !asset && 'frontend/dist missing' }, async () => {
    const r = await fetch(`${base}/assets/${asset}`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  });
  for (const p of ['/', '/app', '/share/abc']) {
    it(`${p} serves index.html with no-cache`, { skip: !hasDist && 'frontend/dist missing' }, async () => {
      const r = await fetch(`${base}${p}`);
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('cache-control'), 'no-cache');
      assert.match(await r.text(), /<div id="root"/);
    });
  }
});
