// Approvals through TeamLife. The promises: the panel sends what TeamLife
// needs and no secret; a decision made in TeamLife counts only from a person
// on the panel's own list, only while the request is pending here; and a
// TeamLife outage never breaks anything on the panel.

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let dir: string;
before(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'bp-teamlife-'));
  process.env.BITPANEL_DB_PATH = path.join(dir, 'users.db');
});
after(() => rmSync(dir, { recursive: true, force: true }));

const KEY = 'k'.repeat(40);
const c = () => import('../control');
const tl = () => import('../teamlife');

beforeEach(async () => {
  for (const k of ['TEAMLIFE_APPROVALS_KEY', 'TEAMLIFE_APPROVALS_URL', 'TEAMLIFE_APPROVERS', 'BITPANEL_URL']) delete process.env[k];
  (await tl()).resetPullClock();
});

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function ask(target = 'shop') {
  return (await c()).requestApproval({ actor: 'agent:opencode', tokenId: null, action: 'delete', target, summary: `remove ${target}` });
}

test('off until a key is set, and nothing is sent', async (t) => {
  const f = t.mock.method(globalThis, 'fetch', async () => reply(200, {}));
  const { sendToTeamlife, pullDecisions, teamlifeConfigured } = await tl();
  assert.equal(teamlifeConfigured(), false);
  assert.equal((await sendToTeamlife(await ask())).ok, false);
  assert.equal(await pullDecisions(), 0);
  assert.equal(f.mock.callCount(), 0);
});

test('a request goes to TeamLife with its deadline and a link back', async (t) => {
  process.env.TEAMLIFE_APPROVALS_KEY = KEY;
  process.env.BITPANEL_URL = 'https://panel.example.com/';
  const seen: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    return reply(201, { ok: true });
  });
  const a = await ask('blog');
  assert.deepEqual(await (await tl()).sendToTeamlife(a), { ok: true, message: 'sent to TeamLife' });
  assert.equal(seen[0].url, 'https://team.bitroot.club/api/external/approvals');
  assert.equal((seen[0].init.headers as Record<string, string>).Authorization, `Bearer ${KEY}`);
  const body = JSON.parse(String(seen[0].init.body));
  assert.equal(body.id, a.id);
  assert.equal(body.status, 'pending');
  assert.equal(body.panelUrl, 'https://panel.example.com/dashboard/activity');
  assert.equal(body.deadline, new Date(a.deadline * 1000).toISOString());
  assert.ok(!('tokenId' in body), 'token ids stay on the panel');
});

test('the key never goes over plain http', async (t) => {
  process.env.TEAMLIFE_APPROVALS_KEY = KEY;
  process.env.TEAMLIFE_APPROVALS_URL = 'http://team.bitroot.club/api/external/approvals';
  const f = t.mock.method(globalThis, 'fetch', async () => reply(200, {}));
  assert.equal((await (await tl()).sendToTeamlife(await ask())).ok, false);
  assert.equal(f.mock.callCount(), 0);
});

test('a TeamLife decision counts only from a listed approver', async (t) => {
  process.env.TEAMLIFE_APPROVALS_KEY = KEY;
  process.env.TEAMLIFE_APPROVERS = 'OWNER@example.com';
  const good = await ask('one');
  const stranger = await ask('two');
  const viaPanel = await ask('three');
  t.mock.method(globalThis, 'fetch', async () =>
    reply(200, {
      approvals: [
        { id: good.id, status: 'approved', decidedBy: 'owner@example.com', decidedVia: 'teamlife' },
        { id: stranger.id, status: 'approved', decidedBy: 'someone@example.com', decidedVia: 'teamlife' },
        // TeamLife only echoing the panel's own state: never applied.
        { id: viaPanel.id, status: 'approved', decidedBy: 'owner@example.com', decidedVia: 'panel' },
        { id: 'notours000', status: 'approved', decidedBy: 'owner@example.com', decidedVia: 'teamlife' },
      ],
    }),
  );
  assert.equal(await (await tl()).pullDecisions(), 1);
  const { getApproval, listAudit } = await c();
  assert.equal(getApproval(good.id)?.status, 'approved');
  assert.equal(getApproval(good.id)?.decidedBy, 'owner@example.com');
  assert.equal(getApproval(stranger.id)?.status, 'pending');
  assert.equal(getApproval(viaPanel.id)?.status, 'pending');
  assert.ok(listAudit({ limit: 5 }).some((e) => e.method === 'APPROVE' && /in TeamLife/.test(e.detail ?? '')));
});

test('with no approvers listed, TeamLife decisions are ignored', async (t) => {
  process.env.TEAMLIFE_APPROVALS_KEY = KEY;
  const a = await ask('four');
  t.mock.method(globalThis, 'fetch', async () =>
    reply(200, { approvals: [{ id: a.id, status: 'approved', decidedBy: 'owner@example.com', decidedVia: 'teamlife' }] }),
  );
  assert.equal(await (await tl()).pullDecisions(), 0);
  assert.equal((await c()).getApproval(a.id)?.status, 'pending');
});

test('a decision made on the panel first is not overwritten', async (t) => {
  process.env.TEAMLIFE_APPROVALS_KEY = KEY;
  process.env.TEAMLIFE_APPROVERS = 'owner@example.com';
  const a = await ask('five');
  (await c()).decideApproval(a.id, false, 'yash@example.com');
  t.mock.method(globalThis, 'fetch', async () =>
    reply(200, { approvals: [{ id: a.id, status: 'approved', decidedBy: 'owner@example.com', decidedVia: 'teamlife' }] }),
  );
  await (await tl()).pullDecisions();
  assert.equal((await c()).getApproval(a.id)?.status, 'rejected');
});

test('fetches at most every 3 seconds, and survives an outage', async (t) => {
  process.env.TEAMLIFE_APPROVALS_KEY = KEY;
  await ask('six');
  const f = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('network down');
  });
  const { pullDecisions } = await tl();
  assert.equal(await pullDecisions(1_000_000), 0);
  assert.equal(await pullDecisions(1_001_000), 0);
  assert.equal(f.mock.callCount(), 1);
  await pullDecisions(1_004_000);
  assert.equal(f.mock.callCount(), 2);
});

test('an agent cannot decide, even through TeamLife', async () => {
  const a = await ask('seven');
  await assert.rejects(c().then((m) => m.decideApproval(a.id, true, 'agent:opencode', 'teamlife')), /agent cannot decide/);
});
