// bitp on a laptop: the panel is another machine (over Tailscale), so it cannot
// read a folder here. These run the real cli/bp.js against a small HTTP server
// that records what bitp sends, and check the npm package ships bp.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createServer, type IncomingMessage } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

const BP = join(process.cwd(), 'cli', 'bp.js');
const TOKEN = `bp_0123abcd_${'A'.repeat(43)}`;

function repo(origin?: string) {
  const dir = mkdtempSync(join(tmpdir(), 'bp-laptop-'));
  const g = (...a: string[]) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).trim();
  g('init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'bitpanel.json'), JSON.stringify({ name: 'shop', source: '.', build: '', start: 'node s.js' }));
  g('add', '-A');
  g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'one');
  if (origin) g('remote', 'add', 'origin', origin);
  return { dir, g, head: g('rev-parse', 'HEAD') };
}

/** Marks the commit as pushed: the remote-tracking branch points at it. */
function pushed(r: ReturnType<typeof repo>) {
  r.g('update-ref', 'refs/remotes/origin/main', r.head);
}

async function withPanel(fn: (url: string, got: Array<{ path: string; body: Record<string, unknown> }>) => Promise<void>) {
  const got: Array<{ path: string; body: Record<string, unknown> }> = [];
  const server = createServer((req: IncomingMessage, res) => {
    let s = '';
    req.on('data', (d) => (s += d)).on('end', () => {
      got.push({ path: req.url ?? '', body: s ? JSON.parse(s) : {} });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ plan: { app: 'shop', steps: [], blockers: [], approval: null, hash: 'x' } }));
    });
  });
  // bitp counts only 127.0.0.1, localhost and ::1 as this machine, so the
  // IPv4-mapped address reaches this test server but looks like another host.
  await new Promise<void>((r) => server.listen(0, '::', r));
  try {
    await fn(`http://[::ffff:127.0.0.1]:${(server.address() as AddressInfo).port}`, got);
  } finally {
    server.close();
  }
}

function bp(dir: string, url: string, args: string[]): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    const home = mkdtempSync(join(tmpdir(), 'bp-home-'));
    const p = spawn(process.execPath, [BP, ...args], {
      cwd: dir,
      env: { PATH: process.env.PATH, HOME: home, BP_URL: url, BP_TOKEN: TOKEN, GIT_TERMINAL_PROMPT: '0' } as unknown as NodeJS.ProcessEnv,
    });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => resolve({ code: code ?? -1, out, err }));
  });
}

test('laptop: a repo without a remote cannot go live, the panel cannot read it', async () => {
  const r = repo();
  await withPanel(async (url, got) => {
    const x = await bp(r.dir, url, ['up', '--plan']);
    assert.equal(x.code, 4, x.err);
    assert.match(x.err, /no remote called origin/);
    assert.equal(got.length, 0);
  });
});

test('laptop: an origin that is a folder here is refused', async () => {
  const r = repo('/tmp/some-bare-repo.git');
  await withPanel(async (url) => {
    const x = await bp(r.dir, url, ['up', '--plan']);
    assert.equal(x.code, 4);
    assert.match(x.err, /folder on this machine/);
  });
});

test('laptop: a commit that is not pushed is refused', async () => {
  const r = repo('https://github.invalid/o/shop.git');
  await withPanel(async (url, got) => {
    const x = await bp(r.dir, url, ['up', '--plan']);
    assert.equal(x.code, 4);
    assert.match(x.err, /not pushed/);
    assert.equal(got.length, 0);
  });
});

test('laptop: a pushed commit is sent with the remote as its source', async () => {
  const r = repo('https://github.com/o/shop.git');
  pushed(r);
  await withPanel(async (url, got) => {
    const x = await bp(r.dir, url, ['up', '--plan']);
    assert.equal(x.code, 0, x.err);
    const spec = got[0].body.spec as Record<string, unknown>;
    assert.equal(spec.source, 'https://github.com/o/shop.git');
    assert.equal(got[0].body.commit, r.head);
  });
});

test('laptop: with deployKey, a GitHub https remote is cloned over ssh', async () => {
  const r = repo('https://github.com/o/shop.git');
  writeFileSync(join(r.dir, 'bitpanel.json'), JSON.stringify({ name: 'shop', source: '.', deployKey: true }));
  r.g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'key');
  r.g('update-ref', 'refs/remotes/origin/main', r.g('rev-parse', 'HEAD'));
  await withPanel(async (url, got) => {
    const x = await bp(r.dir, url, ['up', '--plan']);
    assert.equal(x.code, 0, x.err);
    assert.equal((got[0].body.spec as Record<string, unknown>).source, 'git@github.com:o/shop.git');
  });
});

test('on the server itself, "." stays the local folder', async () => {
  const r = repo();
  // 127.0.0.1 is this machine: no remote needed.
  const server = createServer((req, res) => {
    let s = '';
    req.on('data', (d) => (s += d)).on('end', () => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ plan: { app: 'shop', steps: [], blockers: [], approval: null, hash: 'x' }, sent: JSON.parse(s) }));
      (server as unknown as { sent: unknown }).sent = JSON.parse(s);
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  try {
    const x = await bp(r.dir, `http://127.0.0.1:${(server.address() as AddressInfo).port}`, ['up', '--plan']);
    assert.equal(x.code, 0, x.err);
    const sent = (server as unknown as { sent: { spec: { source: string } } }).sent;
    assert.equal(sent.spec.source, execFileSync('git', ['-C', r.dir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim());
  } finally {
    server.close();
  }
});

test('the bitpanel npm package ships bitp as a command', () => {
  const pkg = JSON.parse(readFileSync(join(process.cwd(), 'cli', 'package.json'), 'utf8'));
  assert.equal(pkg.bin.bitp, 'bp.js');
  assert.equal(pkg.bin.bp, 'bp.js', 'bp stays as an alias');
  assert.ok(pkg.files.includes('bp.js'));
  // The plain listing, not --json: its shape differs between npm versions.
  const packed = spawnSync('npm', ['pack', '--dry-run'], { cwd: join(process.cwd(), 'cli'), encoding: 'utf8' });
  assert.equal(packed.status, 0, packed.stderr);
  assert.match(`${packed.stdout}\n${packed.stderr}`, /\sbp\.js\n/);
  assert.match(readFileSync(BP, 'utf8'), /^#!\/usr\/bin\/env node\n/);
});

test('a token never goes to an internet host over plain http', async () => {
  const r = repo();
  for (const url of ['http://203.0.113.9:3210', 'http://panel.example.com', 'http://[2001:db8::1]:3210', 'ftp://panel.example.com']) {
    const x = await bp(r.dir, url, ['whoami']);
    assert.equal(x.code, 2, `${url}: ${x.err}`);
    assert.match(x.err, /plain http|must start with/, url);
  }
  // This machine is fine over http (here the panel simply is not running).
  for (const url of ['http://127.0.0.1:1', 'http://localhost:1']) {
    const x = await bp(r.dir, url, ['whoami']);
    assert.doesNotMatch(x.err, /plain http/, url);
  }
});
