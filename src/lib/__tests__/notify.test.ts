// Alerts go to the TeamLife app through its external route. These check what
// BitPanel sends, and that it never claims an alert was delivered when it was
// not, which would hide a phone that is not signed in.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { notify, notifyConfigured } from '../notify';

const SECRET = 'k'.repeat(40);
beforeEach(() => {
  for (const k of ['TEAMLIFE_NOTIFY_SECRET', 'TEAMLIFE_NOTIFY_URL', 'NOTIFY_TO', 'BITPANEL_URL']) delete process.env[k];
});

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('off until a long enough secret is set', async () => {
  assert.equal(notifyConfigured(), false);
  process.env.TEAMLIFE_NOTIFY_SECRET = 'short';
  assert.equal(notifyConfigured(), false);
  assert.equal((await notify({ title: 't', message: 'm' })).ok, false);
});

test('sends the alert to TeamLife with the secret, link, tag and recipients', async (t) => {
  process.env.TEAMLIFE_NOTIFY_SECRET = SECRET;
  process.env.BITPANEL_URL = 'https://hetzpanel.bitroot.club/';
  process.env.NOTIFY_TO = 'yt@bitroot.org';
  const seen: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    return reply(200, { ok: true, sent: 1 });
  });
  const r = await notify({ title: 'Approve: delete shop', message: 'agent:opencode asks', urgent: true });
  assert.deepEqual(r, { ok: true, message: 'sent to 1 device' });
  assert.equal(seen[0].url, 'https://team.bitroot.club/api/notifications/external');
  assert.equal((seen[0].init.headers as Record<string, string>).Authorization, `Bearer ${SECRET}`);
  assert.deepEqual(JSON.parse(String(seen[0].init.body)), {
    title: 'Approve: delete shop',
    body: 'agent:opencode asks',
    url: 'https://hetzpanel.bitroot.club/dashboard/activity',
    tag: 'bitpanel-approval',
    to: ['yt@bitroot.org'],
  });
});

test('nothing delivered is reported as a failure, with the reason', async (t) => {
  process.env.TEAMLIFE_NOTIFY_SECRET = SECRET;
  t.mock.method(globalThis, 'fetch', async () => reply(200, { ok: true, sent: 0 }));
  assert.match((await notify({ title: 't', message: 'm' })).message, /no signed-in phone/);
  t.mock.method(globalThis, 'fetch', async () => reply(403, { error: 'x@y.z is not an allowed recipient' }));
  assert.equal((await notify({ title: 't', message: 'm' })).message, 'TeamLife: x@y.z is not an allowed recipient');
});

test('the secret is never sent over plain http', async (t) => {
  process.env.TEAMLIFE_NOTIFY_SECRET = SECRET;
  process.env.TEAMLIFE_NOTIFY_URL = 'http://team.bitroot.club/api/notifications/external';
  const f = t.mock.method(globalThis, 'fetch', async () => reply(200, { sent: 1 }));
  assert.equal((await notify({ title: 't', message: 'm' })).ok, false);
  assert.equal(f.mock.callCount(), 0);
});
