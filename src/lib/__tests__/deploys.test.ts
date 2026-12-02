import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEPLOY_ID, isPanelStack, parseDeploys, startedDeployId } from '../deploys';

test('reads running, ok, failed and lost deploys newest first', () => {
  const out = [
    'bitroot-preview@20261202T101500Z|running',
    'bitroot-preview@20261202T100000Z|0',
    'bitroot-preview@20261202T090000Z|1',
    'bitroot-preview@20261202T080000Z|lost',
    'garbage line',
  ].join('\n');
  const d = parseDeploys(out);
  assert.deepEqual(d.map((x) => x.state), ['running', 'ok', 'failed', 'lost']);
  assert.equal(d[1].code, 0);
  assert.equal(d[1].startedAt, '2026-12-02T10:00:00Z');
  assert.equal(d[2].code, 1);
});

test('takes the started deploy id from the last line only', () => {
  assert.equal(startedDeployId('noise\nweb@20261202T101500Z\n'), 'web@20261202T101500Z');
  assert.equal(startedDeployId('error: a deploy of web is already running'), null);
});

test('deploy ids cannot carry shell syntax or paths', () => {
  assert.equal(DEPLOY_ID.test("web@20261202T101500Z';rm -rf ~'"), false);
  assert.equal(DEPLOY_ID.test('../x@20261202T101500Z'), false);
});

test('the panel stack is refused, services are not', () => {
  for (const n of ['bitroot-panel', 'bitroot-panel-enterprise', 'deploy-webhook', 'cloudflared', 'nginx', 'postgres', 'pm2-logrotate', 'garage', 'pocketbase']) {
    assert.equal(isPanelStack(n), true, n);
  }
  for (const n of ['bitroot-preview', 'rapsap-website', 'panel-docs']) {
    assert.equal(isPanelStack(n), false, n);
  }
});
