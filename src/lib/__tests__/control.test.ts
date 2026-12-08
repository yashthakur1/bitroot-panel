// Tokens, approvals and the gate in front of them. Each test is one promise
// the design makes: a token is stored only as a hash, an agent stays inside
// its API and on this machine, and an approval is spent once, on exactly what
// was approved.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let dir: string;
before(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'bp-control-'));
  process.env.BITPANEL_DB_PATH = path.join(dir, 'users.db');
});
after(() => rmSync(dir, { recursive: true, force: true }));

const c = () => import('../control');
const gate = () => import('../token-auth');
const users = () => import('../users');
const H = (init: Record<string, string>) => new Headers(init);
const bearer = (s: string, extra: Record<string, string> = {}) => H({ authorization: `Bearer ${s}`, ...extra });

const OWNER = 'yash@example.com';

before(async () => {
  await (await users()).createUser({ email: OWNER, password: 'a long password here', role: 'superadmin' });
});

test('a token verifies, and only its hash is stored', async () => {
  const { createToken, verifyToken } = await c();
  const { secret, token } = createToken({ name: 'laptop', kind: 'personal', owner: OWNER, days: 30 });
  assert.match(secret, /^bp_[a-f0-9]{8}_/);
  assert.equal(verifyToken(secret)?.id, token.id);
  assert.ok(!readFileSync(process.env.BITPANEL_DB_PATH!).includes(Buffer.from(secret)), 'the secret is in users.db');
});

test('a wrong, revoked or expired token does not verify', async () => {
  const { createToken, verifyToken, revokeToken } = await c();
  const { secret, token } = createToken({ name: 'ci', kind: 'personal', owner: OWNER, days: 1 });
  assert.equal(verifyToken(secret.slice(0, -1) + (secret.endsWith('A') ? 'B' : 'A')), null);
  assert.equal(verifyToken('bp_00000000_' + 'x'.repeat(43)), null);
  assert.equal(verifyToken('not a token'), null);
  revokeToken(token.id);
  assert.equal(verifyToken(secret), null);

  const { db } = await users();
  const old = createToken({ name: 'old', kind: 'personal', owner: OWNER, days: 1 });
  db().prepare('UPDATE tokens SET expires_at = 1 WHERE id = ?').run(old.token.id);
  assert.equal(verifyToken(old.secret), null);
});

test('bad names and expiries are refused, and two live agents cannot share a name', async () => {
  const { createToken } = await c();
  assert.throws(() => createToken({ name: 'Bad Name', kind: 'personal', owner: OWNER, days: 30 }));
  assert.throws(() => createToken({ name: 'x', kind: 'personal', owner: OWNER, days: 0 }));
  assert.throws(() => createToken({ name: 'x', kind: 'personal', owner: OWNER, days: 366 }));
  createToken({ name: 'twin', kind: 'agent', owner: OWNER, days: 30 });
  assert.throws(() => createToken({ name: 'twin', kind: 'agent', owner: OWNER, days: 30 }), /already has a live token/);
});

test('a personal token acts as its owner, anywhere', async () => {
  const { createToken } = await c();
  const { tokenGate } = await gate();
  const { secret, token } = createToken({ name: 'anywhere', kind: 'personal', owner: OWNER, days: 30 });
  assert.deepEqual(tokenGate(bearer(secret), '/api/projects'), { kind: 'allow', actor: OWNER, tokenId: token.id });
});

test('an agent token is held to /api/v1/ and to this machine', async () => {
  const { createToken } = await c();
  const { tokenGate } = await gate();
  const { secret } = createToken({ name: 'opencode', kind: 'agent', owner: OWNER, days: 30 });
  const ok = tokenGate(bearer(secret), '/api/v1/whoami');
  assert.equal(ok.kind === 'allow' && ok.actor, 'agent:opencode');
  assert.equal(tokenGate(bearer(secret), '/api/projects').kind, 'deny');
  assert.equal(tokenGate(bearer(secret), '/api/approvals').kind, 'deny', 'an agent must not reach the decision route');
  assert.equal(tokenGate(bearer(secret, { 'cf-connecting-ip': '1.2.3.4' }), '/api/v1/whoami').kind, 'deny');
});

test('disabling the owner stops their tokens', async () => {
  const { createToken } = await c();
  const { tokenGate } = await gate();
  const u = await users();
  await u.createUser({ email: 'leaver@example.com', password: 'another long password' });
  const { secret } = createToken({ name: 'leaver', kind: 'agent', owner: 'leaver@example.com', days: 30 });
  assert.equal(tokenGate(bearer(secret), '/api/v1/whoami').kind, 'allow');
  u.setDisabled('leaver@example.com', true);
  assert.equal(tokenGate(bearer(secret), '/api/v1/whoami').kind, 'deny');
});

test('no bp_ token means the gate stays out of the way', async () => {
  const { tokenGate } = await gate();
  assert.equal(tokenGate(H({}), '/api/projects').kind, 'none');
  assert.equal(tokenGate(H({ authorization: 'Bearer something-else' }), '/api/projects').kind, 'none');
});

test('an approval is spent once, on exactly what was approved', async () => {
  const { requestApproval, decideApproval, consumeApproval } = await c();
  const a = requestApproval({ actor: 'agent:opencode', tokenId: null, action: 'delete', target: 'shop', summary: 'remove the old shop' });
  assert.equal(a.status, 'pending');
  assert.equal(consumeApproval(a.id, 'agent:opencode', 'delete', 'shop'), false, 'pending is not approved');
  decideApproval(a.id, true, OWNER);
  assert.equal(consumeApproval(a.id, 'agent:opencode', 'delete', 'other-app'), false);
  assert.equal(consumeApproval(a.id, 'agent:other', 'delete', 'shop'), false);
  assert.equal(consumeApproval(a.id, 'agent:opencode', 'drop', 'shop'), false);
  assert.equal(consumeApproval(a.id, 'agent:opencode', 'delete', 'shop'), true);
  assert.equal(consumeApproval(a.id, 'agent:opencode', 'delete', 'shop'), false, 'used twice');
});

test('a rejected, expired or agent-decided approval gives nothing', async () => {
  const { requestApproval, decideApproval, consumeApproval, getApproval } = await c();
  const { db } = await users();
  const ask = () => requestApproval({ actor: 'agent:opencode', tokenId: null, action: 'delete', target: 'shop', summary: 'x' });

  const r = ask();
  decideApproval(r.id, false, OWNER);
  assert.equal(consumeApproval(r.id, 'agent:opencode', 'delete', 'shop'), false);
  assert.throws(() => decideApproval(r.id, true, OWNER), /already rejected/);

  const late = ask();
  db().prepare('UPDATE approvals SET deadline = 1 WHERE id = ?').run(late.id);
  assert.equal(getApproval(late.id)?.status, 'expired');
  assert.throws(() => decideApproval(late.id, true, OWNER), /already expired/);

  const self = ask();
  assert.throws(() => decideApproval(self.id, true, 'agent:opencode'), /agent cannot decide/);

  const stale = ask();
  decideApproval(stale.id, true, OWNER);
  db().prepare('UPDATE approvals SET deadline = 1 WHERE id = ?').run(stale.id);
  assert.equal(consumeApproval(stale.id, 'agent:opencode', 'delete', 'shop'), false, 'approved too long ago');
});

test('requests and decisions are in the log', async () => {
  const { listAudit } = await c();
  const methods = listAudit({ limit: 500 }).map((e) => e.method);
  for (const m of ['ASK', 'APPROVE', 'REJECT']) assert.ok(methods.includes(m), `${m} is not logged`);
});

test('approval input is checked', async () => {
  const { requestApproval } = await c();
  const base = { actor: 'agent:opencode', tokenId: null, action: 'delete', target: 'shop', summary: 'x' };
  assert.throws(() => requestApproval({ ...base, action: 'rm -rf' }));
  assert.throws(() => requestApproval({ ...base, target: 'a b' }));
  assert.throws(() => requestApproval({ ...base, summary: '' }));
  assert.throws(() => requestApproval({ ...base, summary: 'x'.repeat(301) }));
});
