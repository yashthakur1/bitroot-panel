// Updating to 0.15.0 restarted the panel with `pm2 restart --update-env`, which
// hands pm2 the installer shell's environment and nothing from .env. The
// TeamLife key and BITPANEL_URL were in .env, so approvals silently stopped
// reaching TeamLife until the panel was restarted by hand with panel-restart.
//
// These tests run the real panel-restart with pm2 replaced by a stand-in that
// only records the environment it was given. Nothing is restarted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = join(process.cwd(), 'server-scripts', 'panel-restart');
const INSTALL = readFileSync(join(process.cwd(), 'install.sh'), 'utf8');

function restart(envFile: string, extra: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'panel-restart-'));
  const app = join(dir, 'app');
  const bin = join(dir, 'bin');
  mkdirSync(app);
  mkdirSync(bin);
  writeFileSync(join(app, '.env'), envFile);
  const seen = join(dir, 'pm2-env');
  writeFileSync(join(bin, 'pm2'), `#!/bin/sh\necho "ARGS=$*" > "${seen}"\nenv >> "${seen}"\n`);
  chmodSync(join(bin, 'pm2'), 0o755);
  const r = spawnSync('sh', [SCRIPT], {
    encoding: 'utf8',
    env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir, BITPANEL_APP: app, ...extra } as unknown as NodeJS.ProcessEnv,
  });
  assert.equal(r.status, 0, r.stderr);
  const lines = readFileSync(seen, 'utf8').split('\n');
  const env = Object.fromEntries(lines.filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  return env;
}

test('panel-restart hands pm2 the values in .env', () => {
  const env = restart('TEAMLIFE_APPROVALS_KEY=abc123\nBITPANEL_URL=https://panel.example.com\n# a comment\n\nNEXT_PUBLIC_ADMIN_NAME=Yash Thakur');
  assert.equal(env.TEAMLIFE_APPROVALS_KEY, 'abc123');
  assert.equal(env.BITPANEL_URL, 'https://panel.example.com');
  // A value with a space survives whole, and the last line needs no newline.
  assert.equal(env.NEXT_PUBLIC_ADMIN_NAME, 'Yash Thakur');
  assert.match(env.ARGS, /restart bitroot-panel --update-env/);
});

test('panel-restart keeps a PORT given by the caller when .env has none', () => {
  const env = restart('BITPANEL_URL=https://panel.example.com\n', { PORT: '3210' });
  assert.equal(env.PORT, '3210');
});

test('the installer restarts an existing panel through panel-restart', () => {
  const block = INSTALL.slice(INSTALL.indexOf('pm2_dedupe bitroot-panel'), INSTALL.indexOf('pm2_dedupe nginx'));
  const update = block.slice(block.indexOf('if pm2_has bitroot-panel'), block.lastIndexOf('else'));
  assert.match(update, /"\$BIN_DIR\/panel-restart"/);
  // The scripts must be in ~/bin before the panel restarts.
  assert.ok(INSTALL.indexOf('server-scripts/*') < INSTALL.indexOf('pm2_dedupe bitroot-panel'));
});
