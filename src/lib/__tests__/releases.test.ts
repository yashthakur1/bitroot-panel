import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseReleases, RELEASE_ID } from '../releases';

test('parses kept releases newest first, marking the live one', () => {
  const out = '20261202T083753Z-a14791c|kept\n20261202T083647Z-a14791c|current\n';
  assert.deepEqual(parseReleases(out), [
    { id: '20261202T083753Z-a14791c', current: false, builtAt: '2026-12-02T08:37:53Z', commit: 'a14791c' },
    { id: '20261202T083647Z-a14791c', current: true, builtAt: '2026-12-02T08:36:47Z', commit: 'a14791c' },
  ]);
});

test('ignores noise and refuses ids that could reach a shell', () => {
  assert.deepEqual(parseReleases('error: nope\n\n'), []);
  for (const bad of ['x;rm -rf ~', '20261202T083753Z-a14791c;ls', '../20261202T083753Z-a1']) {
    assert.equal(RELEASE_ID.test(bad), false, bad);
  }
});
