#!/usr/bin/env node
// Thin front door for the installer.
//
// The panel is a server, not a library: it wants pm2, nginx, cloudflared and
// Garage alongside it. npm cannot express that, so this fetches install.sh and
// hands over. Publishing the panel itself to npm would only produce a package
// that could not run.

import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { version } = require('./package.json');

const REPO = 'https://raw.githubusercontent.com/yashthakur1/bitroot-panel';
const DOCS = 'https://yashthakur1.github.io/bitroot-panel/';

const LATEST_RELEASE = 'https://github.com/yashthakur1/bitroot-panel/releases/latest';

// This package is published only when the launcher itself changes, so its own
// version says nothing about the newest panel. GitHub is asked instead, through
// a redirect that needs no credential. BITPANEL_VERSION picks a release by hand.
// Returns null when GitHub cannot say.
function askedOrLatest() {
  const asked = process.env.BITPANEL_VERSION;
  if (asked) {
    const v = /^v?(\d+\.\d+\.\d+)$/.exec(asked)?.[1];
    if (v) return v;
    console.error(`BITPANEL_VERSION must look like 0.15.0, not "${asked}"`);
    process.exit(1);
  }
  const r = spawnSync(
    'curl',
    ['-sSI', '-o', '/dev/null', '-m', '20', '-w', '%{redirect_url}', LATEST_RELEASE],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  );
  return /\/releases\/tag\/v(\d+\.\d+\.\d+)$/.exec((r.stdout ?? '').trim())?.[1] ?? null;
}

// Looked up once, and only by commands that need it. If GitHub cannot say, the
// release this package shipped with is the known-good answer.
let target;
let known;
function release() {
  if (!target) {
    known = askedOrLatest();
    target = known ?? version;
  }
  return target;
}

// Pinned to a release tag rather than main: main moves, a release does not.
const script = (name) => ({
  tag: `${REPO}/v${release()}/${name}`,
  main: `${REPO}/main/${name}`,
});

// --head, so existence is checked without pulling the whole script down and
// throwing it away - the body then gets fetched a second time to actually run.
function reachable(url) {
  const r = spawnSync('curl', ['-fsSL', '--head', '-o', '/dev/null', '-m', '20', url], {
    stdio: 'ignore',
  });
  return r.status === 0;
}

// Falls back rather than failing: a tag can be missing if a release was cut
// by hand, and refusing to install at all would be a worse outcome than
// installing from main and saying so.
function scriptUrl(name) {
  const u = script(name);
  if (reachable(u.tag)) return { url: u.tag, pinned: true };
  return { url: u.main, pinned: false };
}

// git first: it is what is checked out now. The file is what the installer last
// wrote, and covers a shallow checkout that lost its tag.
function installedVersion(dir) {
  const git = spawnSync('git', ['-C', dir, 'describe', '--tags', '--exact-match'], { encoding: 'utf8' });
  let ref = git.status === 0 ? git.stdout : '';
  if (!ref) {
    try {
      ref = /^ref=(.*)$/m.exec(readFileSync(join(dir, '.bitpanel-version'), 'utf8'))?.[1] ?? '';
    } catch {}
  }
  return /^v?(\d+\.\d+\.\d+)/.exec(ref.trim())?.[1] ?? null;
}

// Per field: as strings, 0.9.0 sorts above 0.10.0.
function newerThan(a, b) {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

const cmd = process.argv[2] ?? 'install';

if (cmd === '--version' || cmd === '-v') {
  console.log(version);
  process.exit(0);
}

if (cmd === '--help' || cmd === '-h' || cmd === 'help') {
  console.log(`bitpanel ${version} — installer for BitPanel

  bitpanel install     set up BitPanel on this machine:
                         Linux (Debian/Ubuntu)  -> BitPanel Server
                         Android (Termux)       -> BitPanel Phone Server
  bitpanel update      move an existing install to the newest release
  bitpanel uninstall   remove BitPanel; add --purge to remove your data too
  bitpanel url         print the installer URL without running it
  bitpanel docs        print the documentation link
  bitpanel --version   print this version

The installer is a shell script that installs system packages and starts
services. Read it before running it:

  bitpanel url | xargs curl -fsSL | less

Guides: ${DOCS}server.html and ${DOCS}phone-server.html`);
  process.exit(0);
}

if (cmd === 'url') {
  const { url, pinned } = scriptUrl('install.sh');
  // The warning goes to stderr so `bitpanel url | xargs curl` stays clean.
  // Printing an unpinned URL silently is the failure worth avoiding: it looks
  // identical to a pinned one, and the difference is which code you install.
  if (!pinned) {
    console.warn(`warning: no v${release()} tag found — this is main, not a released version`);
  }
  console.log(url);
  process.exit(0);
}

if (cmd === 'docs') {
  console.log(DOCS);
  process.exit(0);
}

// Removal runs the same way as installation: fetch the release's script and hand
// over. The extra arguments (--purge, --yes) are passed
// through unchanged, and the script does the asking — it is the only side that
// knows what is about to be destroyed.
if (cmd === 'uninstall') {
  const { url } = scriptUrl('uninstall.sh');
  const args = process.argv.slice(3).filter((a) => /^--?[a-z]+$/.test(a));
  console.log(`Fetching ${url}\n`);
  const child = spawn('bash', ['-c', `set -o pipefail; curl -fsSL ${url} | bash -s -- ${args.join(' ')}`], {
    stdio: 'inherit',
  });
  child.on('exit', (code) => process.exit(code ?? 1));
} else {

if (cmd !== 'install' && cmd !== 'update') {
  console.error(`unknown command: ${cmd}\nTry: bitpanel --help`);
  process.exit(1);
}

// Node reports "android" under Termux. That is a machine BitPanel runs on very
// well - it is what it was built for - but this installer is apt/systemd/sudo
// and none of those exist there. Saying "run it on the machine that will host
// the panel" to someone already sitting on that machine is the wrong answer.
if (platform() === 'android') {
  // BitPanel Phone Server: the same command on a phone runs the phone installer
  // from the same release. install.sh is apt/systemd/sudo; install-phone.sh
  // does the same job with pkg, pm2 and Termux:Boot. Run again, it updates.
  const { url, pinned } = scriptUrl('install-phone.sh');
  if (!pinned) console.warn(`warning: no v${release()} tag found — installing from main`);
  console.log(`BitPanel Phone Server ${cmd === 'update' ? 'update' : 'setup'} (Termux)\nFetching ${url}\n`);
  const child = spawn('bash', ['-c', `set -o pipefail; curl -fsSL ${url} | BITPANEL_VERSION=${release()} bash`], {
    stdio: 'inherit',
  });
  child.on('exit', (code) => process.exit(code ?? 1));
} else {

if (platform() !== 'linux') {
  console.error(`BitPanel installs on Linux; this is ${platform()}.
Run it on the machine that will host the panel — see ${DOCS}`);
  process.exit(1);
}

// curl is what actually fetches the script, and its absence produces a bare
// "command not found" from inside bash that reads like the installer failed.
if (spawnSync('curl', ['--version'], { stdio: 'ignore' }).status !== 0) {
  console.error('curl is required and was not found. Install it first: sudo apt install curl');
  process.exit(1);
}

// An update is the installer run again: it keeps .env and moves the checkout to
// the release's tag. The checks are what make it an update - it must not
// install onto a bare machine, must not go backwards, and must not guess which
// release is newest when GitHub did not answer.
if (cmd === 'update') {
  const dir = process.env.BITPANEL_DIR || join(homedir(), 'apps', 'bitroot-panel');
  if (!existsSync(join(dir, '.git'))) {
    console.error(`No BitPanel found in ${dir}. To install it: npx bitpanel@latest install`);
    process.exit(1);
  }
  const have = installedVersion(dir);
  const want = release();
  if (!known) {
    console.error('Could not ask GitHub for the newest release. Nothing was changed.');
    process.exit(1);
  }
  if (have && newerThan(have, want)) {
    console.error(`BitPanel ${have} is installed, which is newer than ${want}. Nothing was changed.`);
    process.exit(1);
  }
  if (have === want) {
    console.log(`BitPanel ${have} is already the newest release.`);
    process.exit(0);
  }
  console.log(`Updating BitPanel ${have ?? '(unknown version)'} -> ${want}`);
}

const { url, pinned } = scriptUrl('install.sh');
if (!pinned && cmd === 'update') {
  console.error(`Could not find release v${release()} on GitHub. Nothing was changed.`);
  process.exit(1);
}
if (!pinned) {
  console.warn(`note: no v${release()} tag published yet — installing from main instead\n`);
}

// Piped straight to bash rather than written to a temp file: nothing is left on
// disk if it fails, and it is the same script the docs tell you to read first.
console.log(`Fetching ${url}\n`);
// The version travels with the request, so the installer can check out the tag
// it belongs to. Without it the script pins itself and then clones
// whatever main is.
const child = spawn('bash', ['-c', `set -o pipefail; curl -fsSL ${url} | BITPANEL_VERSION=${release()} bash`], {
  stdio: 'inherit',
});
child.on('exit', (code) => process.exit(code ?? 1));

}
}
