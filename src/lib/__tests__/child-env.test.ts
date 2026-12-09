// A bitp test app on the server came up with PORT=3210 and every token in the
// panel's .env: the panel ran `project deploy` and `pm2 restart --update-env`
// with its own environment, and pm2 copies the caller's environment into the
// app. An agent's app could have printed the Cloudflare token.
//
// These tests check what a command started by the panel can see, and run a
// real child process to prove it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { childEnv, panelEnvKeys, run } from '../runner';

function panelDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'child-env-'));
  writeFileSync(
    join(dir, '.env'),
    [
      'PORT=3210',
      'SESSION_SECRET=s3cret',
      'CF_API_TOKEN=cf-token',
      'TEAMLIFE_APPROVALS_KEY=tl-key',
      'GARAGE_ADMIN_URL=http://127.0.0.1:3903',
      'SUPERADMIN_EMAIL=boss@example.com',
      'DOMAIN_SUFFIX=example.org',
      'TAILNET_HOST=box.tail.ts.net',
      'NODE_ENV=production',
      '# COMMENTED=1',
      'export EXPORTED_THING=1',
    ].join('\n'),
  );
  writeFileSync(join(dir, '.env.local'), 'LOCAL_ONLY=1\n');
  return dir;
}

const base = (): NodeJS.ProcessEnv => ({
  PATH: '/usr/bin:/bin',
  HOME: '/home/ubuntu',
  USER: 'ubuntu',
  LANG: 'C.UTF-8',
  PORT: '3210',
  SESSION_SECRET: 's3cret',
  CF_API_TOKEN: 'cf-token',
  TEAMLIFE_APPROVALS_KEY: 'tl-key',
  GARAGE_ADMIN_URL: 'http://127.0.0.1:3903',
  SUPERADMIN_EMAIL: 'boss@example.com',
  DOMAIN_SUFFIX: 'example.org',
  TAILNET_HOST: 'box.tail.ts.net',
  NODE_ENV: 'production',
  EXPORTED_THING: '1',
  LOCAL_ONLY: '1',
  // Not in .env, but plainly a secret by name.
  SOME_API_KEY: 'k',
  GITHUB_TOKEN: 'gh',
});

test('reads key names from every .env file, comments skipped', () => {
  const keys = panelEnvKeys(panelDir());
  for (const k of ['PORT', 'SESSION_SECRET', 'CF_API_TOKEN', 'EXPORTED_THING', 'LOCAL_ONLY']) assert.ok(keys.has(k), k);
  assert.ok(!keys.has('COMMENTED'));
});

test('a command does not get the panel port, tokens or other .env settings', () => {
  const env = childEnv(base(), panelDir());
  for (const k of [
    'PORT', 'SESSION_SECRET', 'CF_API_TOKEN', 'TEAMLIFE_APPROVALS_KEY', 'GARAGE_ADMIN_URL',
    'SUPERADMIN_EMAIL', 'EXPORTED_THING', 'LOCAL_ONLY', 'SOME_API_KEY', 'GITHUB_TOKEN',
  ]) {
    assert.equal(env[k], undefined, `${k} must not reach a child command`);
  }
});

test('a command keeps what the scripts need', () => {
  const env = childEnv(base(), panelDir());
  assert.equal(env.DOMAIN_SUFFIX, 'example.org');
  assert.equal(env.TAILNET_HOST, 'box.tail.ts.net');
  assert.equal(env.NODE_ENV, 'production');
  assert.equal(env.HOME, '/home/ubuntu');
  assert.equal(env.USER, 'ubuntu');
  assert.equal(env.LANG, 'C.UTF-8');
  assert.match(env.PATH ?? '', /\/bin:\/usr\/bin:\/bin$/);
});

test('without a .env file, secret-looking names are still removed', () => {
  const env = childEnv(base(), mkdtempSync(join(tmpdir(), 'child-env-none-')));
  assert.equal(env.PORT, undefined);
  assert.equal(env.CF_API_TOKEN, undefined);
  assert.equal(env.SESSION_SECRET, undefined);
  assert.equal(env.DOMAIN_SUFFIX, 'example.org');
});

test('a real child process of the panel cannot see a panel secret', async () => {
  const saved = { secret: process.env.SESSION_SECRET, port: process.env.PORT };
  process.env.SESSION_SECRET = 'must-not-leak';
  process.env.PORT = '3210';
  try {
    const r = await run('echo "secret=${SESSION_SECRET:-none} port=${PORT:-none}"');
    assert.equal(r.output, 'secret=none port=none');
  } finally {
    if (saved.secret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = saved.secret;
    if (saved.port === undefined) delete process.env.PORT;
    else process.env.PORT = saved.port;
  }
});
