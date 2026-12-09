// bitp: the bitpanel.json checks, the planner and who must approve what, and the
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

test('the server’s own apps cannot be managed with bitp', async () => {
  const { parseSpec } = await spec();
  for (const name of ['bitroot-panel', 'nginx', 'cloudflared', 'postgres']) {
    assert.throws(() => parseSpec({ ...base, name }, ROOT), /part of the server/, name);
  }
});

test('unknown fields, and fields not built yet, are refused by name', async () => {
  const { parseSpec } = await spec();
  assert.throws(() => parseSpec({ ...base, prot: 3000 }, ROOT), /unknown field "prot"/);
  assert.throws(() => parseSpec({ ...base, databases: { main: 'postgres' } }, ROOT), /databases must be a list/);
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

async function state(over: Partial<import('../bp-plan').AppState> = {}): Promise<import('../bp-plan').AppState> {
  return {
    type: 'service',
    out: '',
    pgReady: true,
    databases: {},
    domains: [],
    domainDns: {},
    domainTaken: {},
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
  for (const owner of [null, 'owner@example.com', 'agent:other']) {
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
  const p = (await plan()).makePlan(s, await state({ owner: 'agent:opencode' }), C2, 'owner@example.com');
  assert.equal(p.approval, null);
});

test('missing secrets, another source and another port block the plan with what to do', async () => {
  const { parseSpec } = await spec();
  const { makePlan } = await plan();
  const s = parseSpec({ ...base, secrets: ['STRIPE_KEY'], port: 4000 }, ROOT);
  const p = makePlan(s, await state({ source: 'https://github.com/o/other.git' }), C2, 'agent:opencode');
  assert.ok(p.blockers.some((b) => b.includes('bitp env set STRIPE_KEY')));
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
  c.setAppOwner('shop', 'owner@example.com', 'owner@example.com');
  assert.equal(c.appOwner('shop'), 'owner@example.com');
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
function fn(home: string, body: string, env: Record<string, string> = {}, script = SCRIPT) {
  const s = readFileSync(script, 'utf8');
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

// ─── part 2: databases, domains, rollback, remove ────────────────────────────

test('databases: short names become <app>_<name>, main is DATABASE_URL', async () => {
  const { parseSpec } = await spec();
  const s = parseSpec({ ...base, name: 'my-shop', databases: ['main', 'cache'] }, ROOT);
  assert.deepEqual(s.databases, [
    { name: 'main', db: 'my_shop_main', envKey: 'DATABASE_URL' },
    { name: 'cache', db: 'my_shop_cache', envKey: 'CACHE_DATABASE_URL' },
  ]);
  assert.throws(() => parseSpec({ ...base, databases: ['Main'] }, ROOT), /database name/);
  assert.throws(() => parseSpec({ ...base, databases: ['toolongname'] }, ROOT), /database name/);
  assert.throws(() => parseSpec({ ...base, databases: ['main', 'main'] }, ROOT), /twice/);
  assert.throws(() => parseSpec({ ...base, databases: 'main' }, ROOT), /list/);
  assert.throws(() => parseSpec({ ...base, databases: ['main'], secrets: ['DATABASE_URL'] }, ROOT), /DATABASE_URL/);
  assert.throws(() => parseSpec({ ...base, databases: ['main'], env: { DATABASE_URL: 'x' } }, ROOT), /DATABASE_URL/);
});

test('domains: hostnames only, none under the server\'s own domain', async () => {
  const { parseSpec } = await spec();
  const saved = process.env.DOMAIN_SUFFIX;
  process.env.DOMAIN_SUFFIX = 'bitroot.club';
  try {
    assert.deepEqual(parseSpec({ ...base, domains: ['Shop.Example.com', 'shop.example.com'] }, ROOT).domains, ['shop.example.com']);
    assert.throws(() => parseSpec({ ...base, domains: ['shop.bitroot.club'] }, ROOT), /public/);
    assert.throws(() => parseSpec({ ...base, domains: ['not a host'] }, ROOT), /hostname/);
    assert.throws(() => parseSpec({ ...base, domains: [42] }, ROOT), /hostname/);
  } finally {
    if (saved === undefined) delete process.env.DOMAIN_SUFFIX;
    else process.env.DOMAIN_SUFFIX = saved;
  }
});

test('plan: a new database is created once, then only linked', async () => {
  const { parseSpec } = await spec();
  const { makePlan } = await plan();
  const s = parseSpec({ ...base, databases: ['main'] }, ROOT);
  const first = makePlan(s, await state(), C1, 'agent:opencode');
  assert.deepEqual(first.steps.map((x) => x.kind), ['database', 'deploy']);
  assert.equal(first.blockers.length, 0);
  const linked = makePlan(s, await state({ env: { DATABASE_URL: 'postgres://…' }, databases: { shop_main: true } }), C1, 'agent:opencode');
  assert.equal(linked.steps.length, 0);
});

test('plan: bitp will not take over a database it did not make for the app', async () => {
  const { parseSpec } = await spec();
  const { makePlan } = await plan();
  const s = parseSpec({ ...base, databases: ['main'] }, ROOT);
  const p = makePlan(s, await state({ databases: { shop_main: true } }), C1, 'agent:opencode');
  assert.match(p.blockers.join(), /exists already/);
  assert.ok(!p.steps.some((x) => x.kind === 'database'));
  const noPg = makePlan(s, await state({ pgReady: false }), C1, 'agent:opencode');
  assert.match(noPg.blockers.join(), /PostgreSQL is not set up/);
});

test('plan: new domains come after the deploy, with the DNS record to add', async () => {
  const { parseSpec } = await spec();
  const { makePlan } = await plan();
  const s = parseSpec({ ...base, domains: ['shop.example.com', 'old.example.com'] }, ROOT);
  const ip = { 'shop.example.com': { type: 'A' as const, value: '203.0.113.7', auto: false } };
  const p = makePlan(s, await state({ domains: ['old.example.com'], liveCommit: C2, domainDns: ip }), C1, 'agent:opencode');
  assert.deepEqual(p.steps.map((x) => x.kind), ['deploy', 'domain']);
  assert.match(p.steps[1].text, /A record shop\.example\.com → 203\.0\.113\.7/);
  // Through the tunnel the record is a CNAME the panel sets itself.
  const tun = { 'shop.example.com': { type: 'CNAME' as const, value: 'abc.cfargotunnel.com', auto: true } };
  const t = makePlan(s, await state({ domains: ['old.example.com'], liveCommit: C2, domainDns: tun }), C1, 'agent:opencode');
  assert.match(t.steps[1].text, /CNAME shop\.example\.com → abc\.cfargotunnel\.com, set by the panel/);
  const taken = makePlan(s, await state({ domainTaken: { 'shop.example.com': 'blog' } }), C1, 'agent:opencode');
  assert.match(taken.blockers.join(), /attached to blog/);
});

test('releases: parsed newest first; rollback picks the one before live', async () => {
  const { parseReleases, rollbackTarget } = await import('../bp-ops');
  const r = parseReleases('20261208T121417Z-ee4ccf6|current\n20261208T120817Z-e2475ca|kept\n20261207T100000Z-1234567|kept\njunk|kept\n');
  assert.equal(r.length, 3);
  assert.deepEqual(rollbackTarget(r), { id: '20261208T120817Z-e2475ca' });
  assert.deepEqual(rollbackTarget(r, '20261207T100000Z-1234567'), { id: '20261207T100000Z-1234567' });
  assert.match((rollbackTarget(r, '20261208T121417Z-ee4ccf6') as { error: string }).error, /already live/);
  assert.match((rollbackTarget(r, '20260101T000000Z-abcdef0') as { error: string }).error, /not kept/);
  assert.match((rollbackTarget(r, '; rm -rf /') as { error: string }).error, /not a release id/);
  assert.match((rollbackTarget([]) as { error: string }).error, /keeps no releases/);
  assert.match((rollbackTarget([r[0]]) as { error: string }).error, /no earlier release/);
});

test('rollback follows the owner rule; remove always needs a person for an agent', async () => {
  const { rollbackApproval, removeApproval } = await import('../bp-ops');
  assert.equal(rollbackApproval('shop', 'R', 'agent:opencode', 'agent:opencode'), null);
  assert.equal(rollbackApproval('shop', 'R', 'boss@x.io', 'agent:opencode'), null);
  assert.equal(rollbackApproval('shop', 'R', 'agent:opencode', 'boss@x.io')?.target, 'shop@R');
  assert.equal(removeApproval('shop', 'agent:opencode', 'agent:opencode')?.action, 'bp-remove');
  assert.equal(removeApproval('shop', 'boss@x.io', 'agent:opencode'), null);
});

test('static: defaults, and what a static site may not have', async () => {
  const { parseSpec } = await spec();
  const site = { name: 'docs', type: 'static', source: `${ROOT}/docs` };
  const s = parseSpec(site, ROOT);
  assert.equal(s.type, 'static');
  assert.equal(s.build, 'npm run build');
  assert.equal(s.out, 'dist');
  assert.equal(s.releases, true);
  assert.equal(parseSpec({ ...site, build: '' }, ROOT).out, '.');
  assert.equal(parseSpec({ ...site, out: 'build/site' }, ROOT).out, 'build/site');
  for (const k of ['start', 'root', 'releases', 'env', 'secrets', 'databases']) {
    assert.throws(() => parseSpec({ ...site, [k]: k === 'env' ? {} : k === 'releases' ? true : k === 'secrets' || k === 'databases' ? [] : 'x' }, ROOT), /static site/, k);
  }
  assert.throws(() => parseSpec({ ...site, build: 'rm -rf /' }, ROOT), /npm run/);
  assert.throws(() => parseSpec({ ...site, out: '../etc' }, ROOT), /output folder/);
  assert.throws(() => parseSpec({ ...base, out: 'dist' }, ROOT), /static sites only/);
  assert.throws(() => parseSpec({ ...base, name: 'static' }, ROOT), /part of the server/);
});

test('static plan: create builds the commit; later a pinned build; type changes are blocked', async () => {
  const { parseSpec } = await spec();
  const { makePlan } = await plan();
  const s = parseSpec({ name: 'docs', type: 'static', source: `${ROOT}/docs` }, ROOT);
  const created = makePlan(s, await state({ exists: false, type: null, owner: null, source: null, liveCommit: null }), C1, 'agent:opencode');
  assert.deepEqual(created.steps.map((x) => x.kind), ['create-static']);
  assert.equal(created.approval, null);

  const live = { type: 'static' as const, source: `${ROOT}/docs`, build: 'npm run build', out: 'dist', releases: true };
  assert.deepEqual(makePlan(s, await state({ ...live, liveCommit: C1 }), C1, 'agent:opencode').steps, []);
  const next = makePlan(s, await state({ ...live, liveCommit: C2 }), C1, 'agent:opencode');
  assert.deepEqual(next.steps.map((x) => x.kind), ['deploy']);
  const moved = makePlan(s, await state({ ...live, out: 'build', liveCommit: C1 }), C1, 'agent:opencode');
  assert.deepEqual(moved.steps.map((x) => x.kind), ['static-settings', 'deploy']);

  const asService = makePlan(s, await state({ liveCommit: C1 }), C1, 'agent:opencode');
  assert.match(asService.blockers.join(), /is a service here/);
  const theirs = makePlan(s, await state({ ...live, owner: 'boss@x.io', liveCommit: C2 }), C1, 'agent:opencode');
  assert.equal(theirs.approval?.action, 'bp-up');
});

test('static-site pins a build to a commit by the same rules as project', () => {
  const STATIC = path.join(process.cwd(), 'server-scripts', 'static-site');
  const r = repos();
  r.commit('two');
  const c3 = r.commit('three');
  const two = r.g(r.src, 'rev-parse', 'HEAD~1');
  let out = fn(r.home, `pull_checkout ${r.app}`, { DEPLOY_REF: two }, STATIC);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(r.g(r.app, 'rev-parse', 'HEAD'), two);
  out = fn(r.home, `pull_checkout ${r.app}`, { DEPLOY_REF: r.c1 }, STATIC);
  assert.match(out.stderr, /past .* rollback/);
  assert.match(fn(r.home, `pull_checkout ${r.app}`, { DEPLOY_REF: 'x;id' }, STATIC).stderr, /must be a commit hash/);
  assert.equal(fn(r.home, `pull_checkout ${r.app}`, {}, STATIC).status, 0);
  assert.equal(r.g(r.app, 'rev-parse', 'HEAD'), c3);
});

test('static settings carry only what changed', async () => {
  const { parseSpec } = await spec();
  const { makePlan } = await plan();
  const s = parseSpec({ name: 'docs', type: 'static', source: `${ROOT}/docs`, build: '', out: '.' }, ROOT);
  const live = { type: 'static' as const, source: `${ROOT}/docs`, build: 'npm run build', out: '.', releases: true, liveCommit: C1 };
  const p = makePlan(s, await state(live), C1, 'agent:opencode');
  const step = p.steps.find((x) => x.kind === 'static-settings') as { build?: string; out?: string };
  assert.deepEqual({ build: step.build, out: step.out }, { build: '', out: undefined });
});

test('static-site create keeps an empty build ("no build"), defaults an unset one', () => {
  const s = readFileSync(path.join(process.cwd(), 'server-scripts', 'static-site'), 'utf8');
  assert.match(s, /"\$\{BUILD_CMD-npm run build\}"/);
  const run = (env: Record<string, string>) =>
    spawnSync('bash', ['-c', 'printf "%q" "${BUILD_CMD-npm run build}"'], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } as unknown as NodeJS.ProcessEnv }).stdout;
  assert.equal(run({ BUILD_CMD: '' }), "''");
  assert.equal(run({}), 'npm\\ run\\ build');
});

test('deployKey needs an ssh source', async () => {
  const { parseSpec } = await spec();
  assert.equal(parseSpec({ ...base, source: 'git@github.com:o/shop.git', deployKey: true }, ROOT).deployKey, true);
  assert.equal(parseSpec(base, ROOT).deployKey, false);
  assert.throws(() => parseSpec({ ...base, source: 'https://github.com/o/shop.git', deployKey: true }, ROOT), /ssh source/);
  assert.throws(() => parseSpec({ ...base, deployKey: 'yes' }, ROOT), /true or false/);
});
