import { test } from 'node:test';
import assert from 'node:assert/strict';
import { releaseFromLocation, versionInfo } from '../version';

const BASE = 'https://github.com/yashthakur1/bitroot-panel/releases';

test('the redirect names the release', () => {
  assert.equal(releaseFromLocation(`${BASE}/tag/v0.15.0`), '0.15.0');
});

test('anything that is not a release is not a version', () => {
  for (const l of [null, BASE, `${BASE}/tag/nightly`, `${BASE}/tag/v1.2.3-beta`, 'https://github.com/login']) {
    assert.equal(releaseFromLocation(l), null, String(l));
  }
});

test('the panel asks GitHub, and does not follow the redirect', async (t) => {
  const asked: { url: string; init?: RequestInit }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    asked.push({ url, init });
    return new Response(null, { status: 302, headers: { location: `${BASE}/tag/v9.8.7` } });
  });
  assert.equal((await versionInfo(true)).latest, '9.8.7');
  assert.deepEqual(asked.map((a) => a.url), [`${BASE}/latest`]);
  assert.equal(asked[0].init?.redirect, 'manual');
});

test('an unreachable GitHub is unknown, not an error', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('offline');
  });
  const v = await versionInfo(true);
  assert.equal(v.latest, null);
  assert.equal(v.updateAvailable, false);
});

test('an update puts the lock file back before switching releases', async () => {
  const src = (await import('node:fs')).readFileSync('src/lib/version.ts', 'utf8');
  const restore = src.indexOf('checkout -q -- package-lock.json');
  const switchTo = src.indexOf('checkout -q --detach');
  assert.ok(restore > -1 && restore < switchTo, 'the lock file must be restored before the checkout');
});
