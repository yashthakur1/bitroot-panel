// The launcher listed `uninstall` in its help and then refused to run it. Two
// faults sat behind that: a guard rejecting everything except `install` above
// the dispatch, and — after that was moved — a spawn that returns immediately,
// so the branch started the child and then fell through into the guard anyway.
// The help text was checked both times; the command never was.
//
// install then broke the same way: a helper was renamed, one caller was missed,
// and every test still passed because none of them ran it. So the tests at the
// bottom do run it, with curl and bash replaced by stand-ins that only record
// what they were asked to do. Nothing is downloaded, installed or deleted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CLI = join(process.cwd(), 'cli', 'index.js');
const SRC = readFileSync(CLI, 'utf8');

function run(...args: string[]): { out: string; code: number } {
  try {
    return { out: execFileSync('node', [CLI, ...args], { encoding: 'utf8' }), code: 0 };
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string; status?: number };
    return { out: (err.stdout ?? '') + (err.stderr ?? ''), code: err.status ?? 1 };
  }
}

test('every command named in --help has a branch that handles it', () => {
  const names = new Set(
    [...run('--help').out.matchAll(/^\s{2}bitpanel\s+([a-z-]+)\s{2,}/gm)].map((m) => m[1]),
  );
  assert.ok(names.size >= 3, `--help listed too few commands: ${[...names].join(', ')}`);
  for (const cmd of names) {
    assert.ok(
      SRC.includes(`cmd === '${cmd}'`) || cmd === 'install',
      `--help advertises "${cmd}" but the launcher has no branch for it`,
    );
  }
});

test('a branch that spawns cannot fall through to the guard below it', () => {
  // Each spawn must be the last thing its branch does, or the code after it
  // runs while the child is still starting.
  const guard = SRC.indexOf("if (cmd !== 'install'");
  const uninstall = SRC.indexOf("if (cmd === 'uninstall')");
  assert.ok(uninstall > -1 && uninstall < guard, 'uninstall must dispatch before the guard');
  assert.ok(
    SRC.slice(uninstall, guard).includes('} else {'),
    'the uninstall branch must stop execution, not fall into the guard',
  );
});

test('an unknown command is refused', () => {
  const { out, code } = run('definitely-not-a-command');
  assert.match(out, /unknown command/);
  assert.equal(code, 1);
});

test('--version prints a bare version', () => {
  assert.match(run('--version').out.trim(), /^\d+\.\d+\.\d+$/);
});

function sandbox(opts: { installed?: string; tagMissing?: boolean; offline?: boolean; bashExit?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'bitpanel-cli-'));
  const bin = join(dir, 'bin');
  const app = join(dir, 'app');
  const log = join(dir, 'bash.log');
  mkdirSync(bin);
  const stub = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  stub(
    'curl',
    `case "$*" in
*releases/latest*) ${opts.offline ? 'exit 6' : `printf '%s' 'https://github.com/yashthakur1/bitroot-panel/releases/tag/v${LATEST}'`};;
*--head*) exit ${opts.tagMissing ? 22 : 0};;
esac`,
  );
  stub('bash', `printf '%s\\n' "$*" >> '${log}'; exit ${opts.bashExit ?? 0}`);
  stub('git', 'exit 128');
  writeFileSync(log, '');
  if (opts.installed) {
    mkdirSync(join(app, '.git'), { recursive: true });
    writeFileSync(join(app, '.bitpanel-version'), `ref=v${opts.installed}\n`);
  }
  // Lets the Linux path run on a developer's Mac as well as in CI.
  const preload = join(dir, 'linux.cjs');
  writeFileSync(
    preload,
    "require('os').platform = () => process.env.FAKE_PLATFORM; require('module').syncBuiltinESMExports();",
  );
  return (cmd: string, os = 'linux', env: Record<string, string> = {}) => {
    const r = spawnSync(process.execPath, ['-r', preload, CLI, cmd], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:/usr/bin:/bin`, BITPANEL_DIR: app, FAKE_PLATFORM: os, ...env },
    });
    return { out: r.stdout + r.stderr, code: r.status, ran: readFileSync(log, 'utf8') };
  };
}

// Not this package's version: the launcher must follow GitHub, not itself.
const LATEST = '55.4.3';
const VERSION = run('--version').out.trim();

test('install runs the installer pinned to the newest release', () => {
  const r = sandbox()('install');
  assert.equal(r.code, 0, r.out);
  assert.ok(r.ran.includes(`/v${LATEST}/install.sh`), r.out);
  assert.ok(r.ran.includes(`BITPANEL_VERSION=${LATEST}`));
  assert.ok(r.ran.includes('pipefail'), 'a failed download must not look like success');
});

test('uninstall runs the uninstaller', () => {
  assert.ok(sandbox()('uninstall').ran.includes(`/v${LATEST}/uninstall.sh`));
});

test('a failing installer fails the command', () => {
  assert.equal(sandbox({ bashExit: 7 })('install').code, 7);
});

test('update moves an older install to the newest release', () => {
  const r = sandbox({ installed: '0.0.1' })('update');
  assert.equal(r.code, 0, r.out);
  assert.ok(r.ran.includes(`BITPANEL_VERSION=${LATEST}`));
});

for (const [why, opts, os] of [
  ['BitPanel is not installed', {}, 'linux'],
  ['the install is newer', { installed: '99.10.0' }, 'linux'],
  ['the release tag is missing', { installed: '0.0.1', tagMissing: true }, 'linux'],
  ['GitHub does not answer', { installed: '0.0.1', offline: true }, 'linux'],
] as const) {
  test(`update changes nothing when ${why}`, () => {
    const r = sandbox(opts)('update', os);
    assert.equal(r.code, 1, r.out);
    assert.equal(r.ran, '');
  });
}

test('on Termux, install runs the phone installer pinned to the newest release (BitPanel Phone Server)', () => {
  const r = sandbox()('install', 'android');
  assert.equal(r.code, 0, r.out);
  assert.ok(r.ran.includes(`/v${LATEST}/install-phone.sh`), r.out);
  assert.ok(!r.ran.includes('/install.sh'), 'never the apt/systemd installer on a phone');
  assert.ok(r.ran.includes(`BITPANEL_VERSION=${LATEST}`));
  assert.ok(r.ran.includes('pipefail'));
});

test('on Termux, update runs the phone installer again (it keeps .env)', () => {
  const r = sandbox({ installed: '0.0.1' })('update', 'android');
  assert.equal(r.code, 0, r.out);
  assert.ok(r.ran.includes(`/v${LATEST}/install-phone.sh`), r.out);
});

test('update does nothing when already on the newest release', () => {
  const r = sandbox({ installed: LATEST })('update');
  assert.equal(r.code, 0);
  assert.equal(r.ran, '');
});

test('install falls back to its own release when GitHub does not answer', () => {
  assert.ok(sandbox({ offline: true })('install').ran.includes(`BITPANEL_VERSION=${VERSION}`));
});

test('BITPANEL_VERSION picks a release, and junk in it is refused', () => {
  const pick = (v: string) => sandbox()('install', 'linux', { BITPANEL_VERSION: v });
  assert.ok(pick('0.12.1').ran.includes('/v0.12.1/install.sh'));
  const bad = pick('1.0.0; rm -rf x');
  assert.equal(bad.code, 1);
  assert.equal(bad.ran, '');
});

test('url prints the newest release', () => {
  assert.match(sandbox()('url').out, new RegExp(`/v${LATEST}/install.sh`));
});
