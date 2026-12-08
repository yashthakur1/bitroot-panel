// bp: the bitpanel.json checks, the planner and who must approve what, and the
// project script's new parts (pinned commits, settings, live commit) run
// against a real git repo in a temporary folder.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

before(() => {
  process.env.BITPANEL_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), 'bp-db-')), 'users.db');
});

const spec = () => import('../bp-spec');
const plan = () => import('../bp-plan');
const control = () => import('../control');

const ROOT = '/home/ubuntu/hetz-coding-projects';
const C1 = 'a'.repeat(40);
const C2 = 'b'.repeat(40);
const base = { name: 'shop', source: `${ROOT}/shop`, build: 'npm run build', start: 'npm start' };

// ─── bitpanel.json ───────────────────────────────────────────────────────────

test('a minimal file gets safe defaults: private, auto port, no releases', async () => {
  const s = (await spec()).parseSpec(base, ROOT);
  assert.equal(s.public, false);
  assert.equal(s.port, 'auto');
  assert.equal(s.releases, false);
  assert.deepEqual(s.env, {});
});

test('a local source must be a project folder inside the projects root', async () => {
  const { parseSpec } = await spec();
  for (const bad of ['/etc', `${ROOT}`, `${ROOT}/`, '/home/ubuntu/apps/x', `${ROOT}/../x`, `${ROOT}/a b`, `${ROOT}-evil/x`]) {
    assert.throws(() => parseSpec({ ...base, source: bad }, ROOT), /source|project folder|characters/, bad);
  }
  assert.equal(parseSpec({ ...base, source: `${ROOT}/shop/` }, ROOT).source, `${ROOT}/shop`);
  assert.equal(parseSpec({ ...base, source: 'https://github.com/o/r.git' }, ROOT).source, 'https://github.com/o/r.git');
});

test('the server’s own apps cannot be managed with bp', async () => {
  const { parseSpec } = await spec();
  for (const name of ['bitroot-panel', 'nginx', 'cloudflared', 'postgres']) {
    assert.throws(() => parseSpec({ ...base, name }, ROOT), /part of the server/, name);
  }
});

test('unknown fields, and fields not built yet, are refused by name', async () => {
  const { parseSpec } = await spec();
  assert.throws(() => parseSpec({ ...base, prot: 3000 }, ROOT), /unknown field "prot"/);
  assert.throws(() => parseSpec({ ...base, databases: { main: 'postgres' } }, ROOT), /databases .* not supported yet/);
  assert.throws(() => parseSpec({ ...base, type: 'static' }, ROOT), /static/);
});

test('a secret cannot also have a value in env', async () => {
  const { parseSpec } = await spec();
  assert.throws(() => parseSpec({ ...base, env: { API_KEY: 'x' }, secrets: ['API_KEY'] }, ROOT), /both env and secrets/);
});

test('commands and names are checked as the panel checks them', async () => {
  const { parseSpec } = await spec();
  assert.throws(() => parseSpec({ ...base, name: 'Shop' }, ROOT), /lowercase/);
  assert.throws(() => parseSpec({ ...base, build: 'a\nb' }, ROOT));
  assert.throws(() => parseSpec({ ...base, port: 80 }, ROOT), /port/);
});

// ─── the plan ────────────────────────────────────────────────────────────────

async function state(over: Partial<import('../bp-plan').AppState> = {}) {
  return {
    exists: true,
    owner: 'agent:opencode',
    source: `${ROOT}/shop`,
    root: '',
    build: 'npm run build',
    start: 'npm start',
    releases: false,
    port: 3700,
    env: {},
    pendingSecrets: [],
    liveCommit: C1,
    ...over,
  };
}

test('a new app: create then deploy, and an agent needs no approval to create', async () => {
  const s = (await spec()).parseSpec(base, ROOT);
  const p = (await plan()).makePlan(s, await state({ exists: false, owner: null, source: null, liveCommit: null, port: null, build: '', start: '' }), C1, 'agent:opencode');
  assert.deepEqual(p.steps.map((x) => x.kind), ['create', 'settings', 'deploy']);
  assert.equal(p.approval, null);
  assert.deepEqual(p.blockers, []);
});

test('the agent’s own app at the same commit: nothing to do', async () => {
  const s = (await spec()).parseSpec(base, ROOT);
  const p = (await plan()).makePlan(s, await state(), C1, 'agent:opencode');
  assert.deepEqual(p.steps, []);
});

test('the agent’s own app at a new commit: deploy, no approval', async () => {
  const s = (await spec()).parseSpec(base, ROOT);
  const p = (await plan()).makePlan(s, await state(), C2, 'agent:opencode');
  assert.deepEqual(p.steps.map((x) => x.kind), ['deploy']);
  assert.equal(p.approval, null);
});

test('an app the agent did not create needs a person, and the approval is tied to the plan', async () => {
  const s = (await spec()).parseSpec(base, ROOT);
  const { makePlan } = await plan();
  for (const owner of [null, 'yt@bitroot.org', 'agent:other']) {
    const p = makePlan(s, await state({ owner }), C2, 'agent:opencode');
    assert.ok(p.approval, String(owner));
    assert.equal(p.approval!.action, 'bp-up');
    assert.equal(p.approval!.target, `shop@${p.hash}`);
  }
  const a = makePlan(s, await state({ owner: null }), C2, 'agent:opencode');
  const b = makePlan(s, await state({ owner: null }), 'c'.repeat(40), 'agent:opencode');
  assert.notEqual(a.hash, b.hash, 'a different commit must need a new approval');
});

test('a person never waits for approval', async () => {
  const s = (await spec()).parseSpec(base, ROOT);
  const p = (await plan()).makePlan(s, await state({ owner: 'agent:opencode' }), C2, 'yt@bitroot.org');
  assert.equal(p.approval, null);
});

test('missing secrets, another source and another port block the plan with what to do', async () => {
  const { parseSpec } = await spec();
  const { makePlan } = await plan();
  const s = parseSpec({ ...base, secrets: ['STRIPE_KEY'], port: 4000 }, ROOT);
  const p = makePlan(s, await state({ source: 'https://github.com/o/other.git' }), C2, 'agent:opencode');
  assert.ok(p.blockers.some((b) => b.includes('bp env set STRIPE_KEY')));
  assert.ok(p.blockers.some((b) => b.includes('deploys from https://github.com/o/other.git')));
  assert.ok(p.blockers.some((b) => b.includes('port 3700')));
  const ok = makePlan(parseSpec({ ...base, secrets: ['STRIPE_KEY'] }, ROOT), await state({ pendingSecrets: ['STRIPE_KEY'], exists: false, owner: null, source: null }), C2, 'agent:opencode');
  assert.ok(!ok.blockers.some((b) => b.includes('STRIPE_KEY')), 'a secret set before the app exists counts');
});

test('changed env values and settings are planned; unchanged ones are not', async () => {
  const s = (await spec()).parseSpec({ ...base, env: { MODE: 'prod', SAME: '1' }, build: 'npm ci && npm run build' }, ROOT);
  const p = (await plan()).makePlan(s, await state({ env: { MODE: 'dev', SAME: '1' } }), C1, 'agent:opencode');
  assert.deepEqual(p.steps.map((x) => x.kind), ['settings', 'env', 'deploy']);
  const env = p.steps.find((x) => x.kind === 'env') as { keys: string[] };
  assert.deepEqual(env.keys, ['MODE']);
});

test('a bad commit is a blocker', async () => {
  const s = (await spec()).parseSpec(base, ROOT);
  const p = (await plan()).makePlan(s, await state(), 'HEAD', 'agent:opencode');
  assert.ok(p.blockers.some((b) => b.includes('40-character')));
});

// ─── owners ──────────────────────────────────────────────────────────────────

test('app owners are recorded, replaced and written to the log', async () => {
  const c = await control();
  assert.equal(c.appOwner('shop'), null);
  c.setAppOwner('shop', 'agent:opencode', 'agent:opencode');
  assert.equal(c.appOwner('shop'), 'agent:opencode');
  c.setAppOwner('shop', 'yt@bitroot.org', 'yt@bitroot.org');
  assert.equal(c.appOwner('shop'), 'yt@bitroot.org');
  assert.ok(c.listAudit({ limit: 5 }).some((e) => e.method === 'OWN' && e.path === 'shop'));
  assert.throws(() => c.setAppOwner('Bad Name', 'x', 'y'));
  assert.throws(() => c.setAppOwner('shop', 'two words', 'y'));
});

// ─── the project script ──────────────────────────────────────────────────────

const SCRIPT = path.join(process.cwd(), 'server-scripts', 'project');

/** A source repo and a server checkout cloned from it, in a fake HOME. */
function repos() {
  const home = mkdtempSync(path.join(tmpdir(), 'bp-home-'));
  const src = path.join(home, 'src');
  mkdirSync(src);
  const g = (cwd: string, ...a: string[]) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }).trim();
  g(src, 'init', '-q', '-b', 'main');
  g(src, 'config', 'user.email', 't@t');
  g(src, 'config', 'user.name', 't');
  const commit = (msg: string) => {
    writeFileSync(path.join(src, 'f.txt'), msg);
    g(src, 'add', '-A');
    g(src, 'commit', '-qm', msg);
    return g(src, 'rev-parse', 'HEAD');
  };
  const c1 = commit('one');
  mkdirSync(path.join(home, 'apps'));
  execFileSync('git', ['clone', '-q', src, path.join(home, 'apps', 'shop')]);
  return { home, src, g, commit, c1, app: path.join(home, 'apps', 'shop') };
}

/** Runs one function of the project script, with its helpers. */
function fn(home: string, body: string, env: Record<string, string> = {}) {
  const s = readFileSync(SCRIPT, 'utf8');
  const pick = (name: string) => {
    const i = s.indexOf(`\n${name}() {`);
    return s.slice(i, s.indexOf('\n}\n', i) + 3);
  };
  const lib = ['die', 'pull_checkout'].map(pick).join('\n');
  return spawnSync('bash', ['-c', `${lib}\n${body}`], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: home, ...env } as unknown as NodeJS.ProcessEnv,
  });
}

test('a pinned deploy goes to exactly that commit, even when newer ones exist', () => {
  const r = repos();
  r.commit('two');
  const c3 = r.commit('three');
  const two = r.g(r.src, 'rev-parse', 'HEAD~1');
  const out = fn(r.home, `pull_checkout ${r.app}`, { DEPLOY_REF: two });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(r.g(r.app, 'rev-parse', 'HEAD'), two);
  // Without a pin: the newest, as before.
  assert.equal(fn(r.home, `pull_checkout ${r.app}`).status, 0);
  assert.equal(r.g(r.app, 'rev-parse', 'HEAD'), c3);
});

test('a pinned deploy never moves a checkout backwards, and refuses unknown commits', () => {
  const r = repos();
  r.commit('two');
  assert.equal(fn(r.home, `pull_checkout ${r.app}`).status, 0);
  const back = fn(r.home, `pull_checkout ${r.app}`, { DEPLOY_REF: r.c1 });
  assert.notEqual(back.status, 0);
  assert.match(back.stderr, /past .* rollback/);
  const unknown = fn(r.home, `pull_checkout ${r.app}`, { DEPLOY_REF: 'c'.repeat(40) });
  assert.match(unknown.stderr, /not in the source repo/);
  const bad = fn(r.home, `pull_checkout ${r.app}`, { DEPLOY_REF: 'HEAD;rm -rf ~' });
  assert.match(bad.stderr, /must be a commit hash/);
});

test('project settings changes only what is given, and project commit says what is live', () => {
  const r = repos();
  const run = (args: string[], env: Record<string, string> = {}) =>
    spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: r.home, ...env } as unknown as NodeJS.ProcessEnv });
  const conf = path.join(r.home, '.config', 'bitroot-panel', 'projects', 'shop.conf');
  let out = run(['settings', 'shop'], { BUILD_CMD: 'npm run build', START_CMD: 'npm start' });
  assert.equal(out.status, 0, out.stderr);
  out = run(['settings', 'shop'], { BUILD_CMD: 'npm ci && npm run build' });
  assert.equal(out.status, 0, out.stderr);
  const saved = readFileSync(conf, 'utf8');
  assert.match(saved, /BUILD_CMD=npm\\ ci\\ \\&\\&\\ npm\\ run\\ build/);
  assert.match(saved, /START_CMD=npm\\ start/, 'start was not given, so it stays');
  assert.notEqual(run(['settings', 'shop'], { ROOT_DIR: '../x' }).status, 0);
  out = run(['commit', 'shop']);
  assert.equal(out.stdout.trim(), r.c1);
});

test('a local source is trusted by git one folder at a time', async () => {
  const { trustSourceCmd } = await import('../bp-apply');
  const { spawnSync } = await import('node:child_process');
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const home = mkdtempSync(join(tmpdir(), 'trust-'));
  const env = { ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: '1' };
  const cmd = trustSourceCmd('/srv/hetz-coding-projects/my app');
  for (let i = 0; i < 2; i++) assert.equal(spawnSync('sh', ['-c', cmd], { env }).status, 0);
  const out = spawnSync('git', ['config', '--global', '--get-all', 'safe.directory'], { env, encoding: 'utf8' }).stdout;
  assert.deepEqual(out.trim().split('\n'), ['/srv/hetz-coding-projects/my app', '/srv/hetz-coding-projects/my app/.git']);
});
