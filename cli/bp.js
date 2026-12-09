#!/usr/bin/env node
// bitp — make apps live on a BitPanel server from a bitpanel.json file.
//
// A thin client: the panel checks the token, records who owns each app, keeps
// the audit log and asks a person before risky changes. bitp reads the file,
// talks to the panel's /api/v1, and shows what happened. No dependencies.
//
// The token comes from BP_TOKEN or ~/.config/bitpanel/token (bitp login).
// The panel address from BP_URL, then `bitp login --url` (saved in
// ~/.config/bitpanel/config.json), then this machine's panel.
//
// On a laptop the panel is another machine, reached over Tailscale: there the
// source "." means the repo's git remote, and the commit must be pushed.

import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const CONFIG_DIR = join(homedir(), '.config', 'bitpanel');
const TOKEN_FILE = join(CONFIG_DIR, 'token');
const CONFIG_FILE = join(CONFIG_DIR, 'config.json');
const FILE = 'bitpanel.json';

// Exit codes, so an agent can branch without reading text.
const OK = 0, FAIL = 1, USAGE = 2, NOT_APPROVED = 3, BLOCKED = 4, AUTH = 5;

// ─── arguments ───────────────────────────────────────────────────────────────

const argv = process.argv.slice(2);
const flags = new Set(argv.filter((a) => a.startsWith('--')));
const opt = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const VALUED = new Set(['--file', '--lines', '--limit', '--dir', '--app', '--url']);
const words = argv.filter((a, i) => !a.startsWith('--') && !VALUED.has(argv[i - 1]));
const JSON_OUT = flags.has('--json');

function out(human, data) {
  if (JSON_OUT) console.log(JSON.stringify(data, null, 2));
  else if (human) console.log(human);
}

/** Every error ends with what to do next. */
function fail(message, next, code = FAIL, data = {}) {
  if (JSON_OUT) console.log(JSON.stringify({ ok: false, error: message, next: next ?? null, ...data }, null, 2));
  else {
    console.error(`error: ${message}`);
    if (next) console.error(`next:  ${next}`);
  }
  process.exit(code);
}

// ─── connection ──────────────────────────────────────────────────────────────

function savedConfig() {
  try {
    return JSON.parse(readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function panelUrl() {
  if (process.env.BP_URL) return process.env.BP_URL.replace(/\/+$/, '');
  if (typeof savedConfig().url === 'string') return savedConfig().url;
  // On the server itself: the panel's own port, from its .env.
  let port = '3210';
  try {
    const env = readFileSync(join(homedir(), 'apps', 'bitroot-panel', '.env'), 'utf8');
    port = /^PORT=(\d+)\s*$/m.exec(env)?.[1] ?? port;
  } catch {
    // not on the server; the default is right for a standard install
  }
  return `http://127.0.0.1:${port}`;
}

/**
 * A token must not cross the internet in plain HTTP. http:// is fine to this
 * machine, to a Tailscale address (100.64.0.0/10, *.ts.net) and to a bare
 * MagicDNS or LAN name (no dot): those are local or WireGuard-encrypted.
 * Anything else needs https://.
 */
function assertSafeUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    fail(`the panel address is not a URL: ${raw}`, 'for example: bitp login --url http://my-server:3210', USAGE);
  }
  if (u.protocol === 'https:') return;
  if (u.protocol !== 'http:') fail('the panel address must start with http:// or https://', null, USAGE);
  const h = u.hostname.replace(/^\[|\]$/g, '');
  const tailnet = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(h) || h.endsWith('.ts.net');
  const local = ['localhost', '127.0.0.1', '::1'].includes(h) || /^127\./.test(h) || /^::ffff:127\./.test(h) || h === '::ffff:7f00:1';
  if (tailnet || local || !h.includes('.') && !h.includes(':')) return;
  fail(
    `not sending a token to ${u.host} over plain http`,
    'use https://, or reach the panel over Tailscale (http://<tailscale-name>:3210)',
    USAGE,
  );
}

/** True when the panel is another machine: then it cannot read folders here. */
function panelIsRemote() {
  try {
    return !['127.0.0.1', 'localhost', '[::1]', '::1'].includes(new URL(panelUrl()).hostname);
  } catch {
    return false;
  }
}

function token() {
  if (process.env.BP_TOKEN) return process.env.BP_TOKEN.trim();
  try {
    return readFileSync(TOKEN_FILE, 'utf8').trim();
  } catch {
    return null;
  }
}

async function api(method, path, body, { raw = false } = {}) {
  assertSafeUrl(panelUrl());
  const t = token();
  if (!t) fail('no token', 'run: bitp login   (or set BP_TOKEN)', AUTH);
  let res;
  try {
    res = await fetch(panelUrl() + path, {
      method,
      headers: { authorization: `Bearer ${t}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    fail(`cannot reach the panel at ${panelUrl()} (${e.cause?.code ?? e.message})`, 'check that the panel is running, or set BP_URL');
  }
  if (raw && res.ok && (res.headers.get('content-type') ?? '').startsWith('text/plain')) return { res };
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) fail(data.error ?? 'the token was refused', 'run: bitp login   with a valid token', AUTH);
  return { res, data };
}

// ─── project files ───────────────────────────────────────────────────────────

function git(dir, ...args) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function readSpec() {
  const dir = resolve(opt('--dir', '.'));
  const file = resolve(dir, opt('--file', FILE));
  if (!existsSync(file)) fail(`no ${FILE} in ${dir}`, 'run: bitp init', USAGE);
  let spec;
  try {
    spec = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    fail(`${file} is not valid JSON: ${e.message}`, `fix ${FILE}`, USAGE);
  }
  if (typeof spec.name !== 'string') fail(`${FILE} has no name`, `add "name" to ${FILE}`, USAGE);

  let top;
  try {
    top = git(dir, 'rev-parse', '--show-toplevel');
  } catch {
    fail(`${dir} is not in a git repo`, 'run: git init && git add -A && git commit -m "first commit"', USAGE);
  }
  // Every release is one commit, so the panel can always say what is live and
  // roll back to it. Changes not committed would be on no commit at all.
  const dirty = git(top, 'status', '--porcelain');
  if (dirty) fail('there are uncommitted changes', 'commit them first: git add -A && git commit', BLOCKED, { changes: dirty.split('\n') });
  let commit;
  try {
    commit = git(top, 'rev-parse', 'HEAD');
  } catch {
    fail('the repo has no commits yet', 'commit first: git add -A && git commit -m "first commit"', USAGE);
  }

  let source = spec.source === undefined || spec.source === '.' ? top : spec.source;
  if (panelIsRemote() && source.startsWith('/')) source = remoteSource(top, commit, spec);
  return { spec: { ...spec, source }, commit, dir: top };
}

// From a laptop the server cannot read this folder, so it clones the repo's
// remote instead, and can only deploy a commit that is on it.
function remoteSource(top, commit, spec) {
  let origin;
  try {
    origin = git(top, 'remote', 'get-url', 'origin');
  } catch {
    fail('this repo has no remote called origin', 'the panel is another machine: push the repo (for example to GitHub) first', BLOCKED);
  }
  if (/^(\/|file:|\.)/.test(origin)) fail(`origin is a folder on this machine (${origin})`, 'push the repo to GitHub or similar, and set that as origin', BLOCKED);
  try {
    git(top, 'fetch', '--quiet', 'origin');
  } catch {
    // offline or no access: the check below then uses what this repo knows
  }
  if (!git(top, 'branch', '-r', '--contains', commit)) {
    fail(`commit ${commit.slice(0, 7)} is not pushed to origin`, 'run: git push', BLOCKED, { commit });
  }
  // A private GitHub repo is read over ssh with the app's deploy key.
  const gh = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(\.git)?\/?$/.exec(origin);
  if (spec.deployKey && gh) return `git@github.com:${gh[1]}/${gh[2]}.git`;
  return origin;
}

// ─── approvals ───────────────────────────────────────────────────────────────

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Asks a person, and waits for the answer. Resolves to the approval id. */
async function getApproval(need) {
  const { res, data } = await api('POST', '/api/v1/approvals', need);
  if (!res.ok) fail(data.error ?? `could not ask for approval (HTTP ${res.status})`);
  const id = data.approval.id;
  if (!JSON_OUT) {
    console.error(`\n⏳ Waiting for approval: ${need.summary}`);
    console.error(`   Approve or reject in TeamLife (Alerts → Approvals) or on the panel: ${data.approveAt}`);
    console.error(`   Request ${id}. It expires in 15 minutes.\n`);
  }
  for (;;) {
    await sleep(5000);
    const r = await api('GET', `/api/v1/approvals/${id}`);
    const status = r.data.approval?.status;
    if (status === 'approved') {
      if (!JSON_OUT) console.error(`✓ approved by ${r.data.approval.decidedBy}\n`);
      return id;
    }
    if (status === 'rejected') fail(`rejected by ${r.data.approval.decidedBy}`, 'ask the person why, change the plan, and try again', NOT_APPROVED);
    if (status === 'expired' || status === 'used') fail(`the request ${status === 'used' ? 'was already used' : 'expired before anyone decided'}`, 'run the command again', NOT_APPROVED);
  }
}

// ─── streaming ───────────────────────────────────────────────────────────────

async function stream(res) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let code = null;
  let tail = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    let text = tail + dec.decode(value, { stream: true });
    // Hold back a partial marker split across chunks.
    const cut = text.lastIndexOf('[[');
    if (cut >= 0 && !text.slice(cut).includes(']]')) {
      tail = text.slice(cut);
      text = text.slice(0, cut);
    } else tail = '';
    const m = /\[\[EXIT:(\d+)\]\]/.exec(text);
    if (m) {
      code = Number(m[1]);
      text = text.replace(m[0], '');
    }
    if (!JSON_OUT) process.stdout.write(text);
  }
  return code;
}

// ─── commands ────────────────────────────────────────────────────────────────

async function cmdLogin() {
  // bitp login --url http://my-server:3210 : a panel on another machine, over Tailscale.
  const url = opt('--url', null);
  if (url !== null) {
    let u;
    try {
      u = new URL(url);
    } catch {
      fail('that is not a URL', 'for example: bitp login --url http://my-server:3210', USAGE);
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') fail('the URL must start with http:// or https://', null, USAGE);
    process.env.BP_URL = u.origin;
  }
  console.error('Paste a BitPanel token (panel → Activity → Tokens), then press Enter:');
  const t = (await readSecret()).trim();
  if (!/^bp_[a-f0-9]{8}_[A-Za-z0-9_-]{43}$/.test(t)) fail('that does not look like a BitPanel token', 'copy the whole token, starting with bp_', USAGE);
  process.env.BP_TOKEN = t;
  const { data } = await api('GET', '/api/v1/whoami');
  mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(TOKEN_FILE, t + '\n', { mode: 0o600 });
  chmodSync(TOKEN_FILE, 0o600);
  if (url !== null) writeFileSync(CONFIG_FILE, JSON.stringify({ ...savedConfig(), url: process.env.BP_URL }, null, 2) + '\n', { mode: 0o600 });
  out(`✓ signed in as ${data.actor}. Token saved in ${TOKEN_FILE}`, { ok: true, actor: data.actor, file: TOKEN_FILE });
}

async function cmdWhoami() {
  const { data } = await api('GET', '/api/v1/whoami');
  out(`${data.actor}${data.token ? ` (token ${data.token.name}, ${data.token.kind}, expires ${new Date(data.token.expiresAt * 1000).toISOString().slice(0, 10)})` : ''}\npanel: ${panelUrl()}`, data);
}

function detect(dir) {
  const has = (f) => existsSync(join(dir, f));
  if (has('artisan') && has('composer.json')) {
    return { build: 'composer install --no-dev --optimize-autoloader', start: 'php artisan serve --host=127.0.0.1 --port=$PORT', kind: 'Laravel' };
  }
  if (has('package.json')) {
    let pkg = {};
    try {
      pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    } catch {
      // keep the defaults
    }
    const s = pkg.scripts ?? {};
    return { build: s.build ? 'npm run build' : '', start: s.start ? 'npm start' : 'node index.js', kind: 'Node' };
  }
  if (has('requirements.txt') || has('pyproject.toml')) return { build: '', start: '', kind: 'Python (set "start" yourself)' };
  return { build: '', start: '', kind: 'unknown (set "build" and "start" yourself)' };
}

async function cmdInit() {
  const dir = resolve(opt('--dir', '.'));
  const file = join(dir, FILE);
  if (existsSync(file) && !flags.has('--force')) fail(`${FILE} already exists`, `edit it, or run: bitp init --force`, USAGE);
  const name = (words[1] ?? basename(dir)).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
  if (!name) fail('could not make an app name from the folder name', 'run: bitp init <name>', USAGE);
  const d = detect(dir);
  const spec = {
    name,
    type: 'service',
    source: '.',
    build: d.build,
    start: d.start,
    port: 'auto',
    public: false,
    releases: true,
    env: {},
    secrets: [],
  };
  writeFileSync(file, JSON.stringify(spec, null, 2) + '\n');
  out(
    `✓ wrote ${FILE} for ${name} (${d.kind})\n` +
      `next: check build and start, list secret names in "secrets", then:\n` +
      `      git add ${FILE} && git commit -m "Add bitpanel.json" && bitp up --plan`,
    { ok: true, file, spec },
  );
}

function showPlan(plan) {
  if (JSON_OUT) return;
  if (!plan.steps.length && !plan.blockers.length) {
    console.log(`${plan.app} is up to date. Nothing to do.`);
    return;
  }
  console.log(`Plan for ${plan.app}:`);
  for (const s of plan.steps) console.log(`  • ${s.text}`);
  for (const b of plan.blockers) console.log(`  ✗ ${b}`);
  if (plan.approval) console.log(`  ⚠ needs approval from a person: ${plan.approval.summary}`);
}

async function cmdUp() {
  const { spec, commit } = readSpec();
  const path = `/api/v1/apps/${encodeURIComponent(spec.name)}`;

  if (flags.has('--plan')) {
    const { res, data } = await api('POST', `${path}/plan`, { spec, commit });
    if (!res.ok) fail(data.error ?? `HTTP ${res.status}`, `fix ${FILE}`, res.status === 400 ? USAGE : FAIL);
    showPlan(data.plan);
    out(null, { ok: data.plan.blockers.length === 0, plan: data.plan });
    process.exit(data.plan.blockers.length ? BLOCKED : OK);
  }

  let approval;
  for (let attempt = 0; attempt < 2; attempt++) {
    const { res, data } = await api('POST', `${path}/up`, { spec, commit, approval }, { raw: true });
    if (!data) {
      const code = await stream(res);
      if (code === 0) {
        out(null, { ok: true, app: spec.name, commit });
        process.exit(OK);
      }
      fail(`bitp up for ${spec.name} did not finish`, `read the output above, then: bitp logs ${spec.name}`, FAIL, { app: spec.name });
    }
    if (data.upToDate) {
      out(`${spec.name} is up to date at ${commit.slice(0, 7)}. Nothing to do.`, { ok: true, upToDate: true, plan: data.plan });
      process.exit(OK);
    }
    if (res.status === 409) {
      if (data.plan) showPlan(data.plan);
      fail(data.error, 'fix the items marked ✗, then run bitp up again', BLOCKED, { plan: data.plan });
    }
    if (res.status === 428 && !approval) {
      showPlan(data.plan);
      approval = await getApproval(data.approval);
      continue;
    }
    fail(data.error ?? `HTTP ${res.status}`, res.status === 400 ? `fix ${FILE}` : 'run: bitp status ' + spec.name, res.status === 400 ? USAGE : FAIL);
  }
  fail('the plan changed while waiting for approval', 'run bitp up again', FAIL);
}

function appName() {
  if (words[1]) return words[1];
  try {
    return JSON.parse(readFileSync(resolve(opt('--dir', '.'), FILE), 'utf8')).name;
  } catch {
    fail('which app?', `run it in a folder with ${FILE}, or name the app: bitp ${words[0]} <app>`, USAGE);
  }
}

async function cmdStatus() {
  if (!words[1] && !existsSync(resolve(opt('--dir', '.'), FILE))) {
    const { data } = await api('GET', '/api/v1/apps');
    out(data.apps.map((a) => `${a.name.padEnd(28)} ${a.status.padEnd(10)} ${a.owner ?? '-'}`).join('\n'), data);
    return;
  }
  const name = appName();
  const { res, data } = await api('GET', `/api/v1/apps/${encodeURIComponent(name)}`);
  if (!res.ok) fail(data.error ?? `HTTP ${res.status}`);
  if (!data.exists) fail(`no app called ${name}`, 'create it with: bitp up', FAIL, data);
  const p = data.process;
  out(
    [
      data.type === 'static'
        ? `${name}: static site, served by nginx`
        : `${name}: ${p ? p.status : 'not running'}${p ? `, ${p.memoryMb} MB, ${p.restarts} restarts` : ''}`,
      `owner:   ${data.owner ?? 'nobody recorded (made before bitp)'}`,
      `commit:  ${data.commit ? data.commit.slice(0, 7) : 'unknown'}`,
      `port:    ${data.port ?? '-'}    releases: ${data.releases ? 'on' : 'off'}`,
      `source:  ${data.source ?? '-'}`,
      ...(data.type === 'static' ? [] : [`env:     ${data.env.map((e) => e.key).join(', ') || '(none)'}`]),
      ...(data.domains?.length
        ? [`domains: ${data.domains.map((d) => `${d.domain}${d.active ? '' : ' (waiting for DNS)'}`).join(', ')}`]
        : []),
    ].join('\n'),
    data,
  );
}

async function cmdLogs() {
  const name = appName();
  const lines = opt('--lines', '100');
  const { res, data } = await api('GET', `/api/v1/apps/${encodeURIComponent(name)}/logs?lines=${encodeURIComponent(lines)}`);
  if (!res.ok) fail(data.error ?? `HTTP ${res.status}`);
  out(data.logs, data);
}

async function readSecret() {
  if (!process.stdin.isTTY) {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
  }
  // Typed by a person: not echoed, so it is not on screen or in a recording.
  return new Promise((done) => {
    const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    rl._writeToOutput = () => {};
    rl.question('', (v) => {
      rl.close();
      process.stderr.write('\n');
      done(v);
    });
  });
}

async function cmdEnv() {
  const sub = words[1];
  if (sub === 'list' || !sub) {
    const name = words[2] ?? opt('--app', null) ?? appNameFromFile();
    const { res, data } = await api('GET', `/api/v1/apps/${encodeURIComponent(name)}/env`);
    if (!res.ok) fail(data.error ?? `HTTP ${res.status}`);
    const lines = data.env.map((e) => `${e.key}${e.secret ? '   (secret)' : ''}`);
    if (data.pending?.length) lines.push(`waiting for bitp up: ${data.pending.join(', ')}`);
    out(lines.join('\n') || '(no env)', data);
    return;
  }
  if (sub !== 'set' && sub !== 'unset') fail(`unknown: bitp env ${sub}`, 'use: bitp env list | set KEY | unset KEY', USAGE);

  // bitp env set KEY [--app name]: the value comes from stdin, never argv.
  const keys = words.slice(2);
  if (!keys.length) fail(`which key?`, sub === 'set' ? 'run: echo "value" | bitp env set KEY' : 'run: bitp env unset KEY', USAGE);
  const name = opt('--app', null) ?? appNameFromFile();
  let vars;
  if (sub === 'set') {
    if (keys.length > 1) fail('set one key at a time', 'run: bitp env set KEY, once per key', USAGE);
    if (process.stdin.isTTY && !JSON_OUT) console.error(`Value for ${keys[0]} (not shown):`);
    vars = [{ key: keys[0], value: await readSecret() }];
  } else {
    vars = keys.map((k) => ({ key: k, value: null }));
  }
  const body = { vars, restart: !flags.has('--no-restart') };
  for (let attempt = 0; attempt < 2; attempt++) {
    const { res, data } = await api('POST', `/api/v1/apps/${encodeURIComponent(name)}/env`, body);
    if (res.status === 428 && !body.approval) {
      body.approval = await getApproval(data.approval);
      continue;
    }
    if (!res.ok) fail(data.error ?? `HTTP ${res.status}`, null, res.status === 400 ? USAGE : FAIL);
    if (data.pending) out(`✓ ${data.keys.join(', ')} saved; it goes into ${name} when bitp up creates it`, data);
    else out(`✓ ${sub === 'set' ? 'set' : 'removed'} ${data.keys.join(', ')} on ${name}${data.restarted ? ', restarted' : ''}${data.missing?.length ? `\n  not in the running process: ${data.missing.join(', ')}` : ''}${data.lingering?.length ? `\n  still in the running process: ${data.lingering.join(', ')}` : ''}`, data);
    return;
  }
}

function appNameFromFile() {
  try {
    return JSON.parse(readFileSync(resolve(opt('--dir', '.'), FILE), 'utf8')).name;
  } catch {
    fail('which app?', `run it in a folder with ${FILE}, or add --app <name>`, USAGE);
  }
}

async function cmdHistory() {
  const name = words[1] ?? (existsSync(resolve(opt('--dir', '.'), FILE)) ? appNameFromFile() : null);
  const q = new URLSearchParams({ limit: opt('--limit', '30') });
  if (name) q.set('app', name);
  const { res, data } = await api('GET', `/api/v1/history?${q}`);
  if (!res.ok) fail(data.error ?? `HTTP ${res.status}`);
  out(
    data.entries
      .map((e) => `${new Date(e.at * 1000).toISOString().replace('T', ' ').slice(0, 19)}  ${e.actor.padEnd(24)} ${e.method.padEnd(8)} ${e.path}${e.detail ? `  — ${e.detail}` : ''}`)
      .join('\n') || '(nothing yet)',
    data,
  );
}

async function cmdAdopt() {
  const [, name, owner] = words;
  if (!name || !owner) fail('bitp adopt needs an app and an owner', 'run: bitp adopt <app> <owner>, for example: bitp adopt shop agent:opencode', USAGE);
  const { res, data } = await api('POST', `/api/v1/apps/${encodeURIComponent(name)}/owner`, { owner });
  if (!res.ok) fail(data.error ?? `HTTP ${res.status}`);
  out(`✓ ${name} is now owned by ${owner}`, data);
}

async function cmdReleases() {
  const name = appName();
  const { res, data } = await api('GET', `/api/v1/apps/${encodeURIComponent(name)}/releases`);
  if (!res.ok) fail(data.error ?? `HTTP ${res.status}`);
  if (!data.releases.length) fail(`${name} keeps no releases`, 'set "releases": true in bitpanel.json, then bitp up', FAIL, data);
  out(data.releases.map((r) => `${r.id}${r.current ? '   live' : ''}`).join('\n'), data);
}

// bitp rollback [app] [release]: the release before the live one, unless named.
async function cmdRollback() {
  const name = words[1] && !/^[0-9]{8}T/.test(words[1]) ? words[1] : appNameFromFile();
  const release = words.find((w, i) => i > 0 && /^[0-9]{8}T[0-9]{6}Z-[0-9a-f]+$/.test(w));
  const path = `/api/v1/apps/${encodeURIComponent(name)}/rollback`;
  let approval;
  for (let attempt = 0; attempt < 2; attempt++) {
    const { res, data } = await api('POST', path, { release, approval }, { raw: true });
    if (!data) {
      const code = await stream(res);
      if (code === 0) {
        out(null, { ok: true, app: name });
        process.exit(OK);
      }
      fail(`rollback of ${name} did not finish`, `read the output above, then: bitp status ${name}`, FAIL);
    }
    if (res.status === 409) fail(data.error, 'see: bitp releases ' + name, BLOCKED, data);
    if (res.status === 428 && !approval) {
      approval = await getApproval(data.approval);
      continue;
    }
    fail(data.error ?? `HTTP ${res.status}`, null, FAIL, data);
  }
  fail('the releases changed while waiting for approval', 'run bitp rollback again', FAIL);
}

// bitp remove <app>: the app must be named; it is never taken from bitpanel.json.
async function cmdRemove() {
  const name = words[1];
  if (!name) fail('bitp remove needs the app name', 'run: bitp remove <app>', USAGE);
  const path = `/api/v1/apps/${encodeURIComponent(name)}`;
  let approval;
  for (let attempt = 0; attempt < 2; attempt++) {
    const { res, data } = await api('DELETE', path, { approval });
    if (res.status === 428 && !approval) {
      approval = await getApproval(data.approval);
      continue;
    }
    if (!res.ok) fail(data.error ?? `HTTP ${res.status}`, null, res.status === 404 ? BLOCKED : FAIL, data);
    out(`✓ removed ${name}. Kept: ${data.kept.join(', ')}`, data);
    return;
  }
  fail('could not remove ' + name, null, FAIL);
}

async function cmdDeployKey() {
  const name = appName();
  const { res, data } = await api('GET', `/api/v1/apps/${encodeURIComponent(name)}/deploy-key`);
  if (!res.ok) fail(data.error ?? `HTTP ${res.status}`);
  out(
    [
      data.publicKey,
      '',
      `Add it to the repo as a read-only deploy key (GitHub: Settings → Deploy keys → Add).`,
      `Then set "deployKey": true and an ssh source in ${FILE}, or leave "source": "." on a laptop.`,
    ].join('\n'),
    data,
  );
}

const HELP = `bitp — make apps live on this BitPanel server

  bitp login [--url URL]        save a token (read from stdin, not shown), and the
                              panel's address when it is another machine
  bitp whoami                   who the token acts as
  bitp init [name]              write bitpanel.json for this folder
  bitp up --plan                show what bitp up would change
  bitp up                       make the server match bitpanel.json
  bitp status [app]             one app, or every app with its owner
  bitp logs [app] [--lines N]   recent logs
  bitp env list [app]           key names (values are never shown)
  bitp env set KEY              value from stdin:  echo "v" | bitp env set KEY
  bitp env unset KEY...
  bitp history [app]            who changed what
  bitp releases [app]           kept releases, newest first
  bitp rollback [app] [id]      serve the release before the live one, or the one named
  bitp remove <app>             take an app off the server (files and databases are kept)
  bitp deploy-key [app]         the server's key for a private repo
  bitp adopt <app> <owner>      (people only) set who owns an app

  --json   output for scripts and agents     --dir D   project folder
  exit codes: 0 ok, 1 failed, 2 usage, 3 not approved, 4 blocked, 5 token
  bp is the old name of bitp and still works.`;

const commands = {
  login: cmdLogin,
  whoami: cmdWhoami,
  init: cmdInit,
  up: cmdUp,
  status: cmdStatus,
  logs: cmdLogs,
  env: cmdEnv,
  history: cmdHistory,
  releases: cmdReleases,
  rollback: cmdRollback,
  remove: cmdRemove,
  'deploy-key': cmdDeployKey,
  adopt: cmdAdopt,
};

const cmd = words[0];
if (!cmd || flags.has('--help') || cmd === 'help') {
  console.log(HELP);
  process.exit(cmd || flags.has('--help') ? OK : USAGE);
}
if (!commands[cmd]) fail(`unknown command: ${cmd}`, 'run: bitp help', USAGE);
await commands[cmd]();

