// Phone alerts through the TeamLife app: an approval waiting is useless if
// nobody knows it is waiting.
//
// TeamLife (team.bitroot.club) already pushes to its phone app. Its route
// /api/notifications/external takes a shared secret, and sends only to the
// people TeamLife itself allows (EXTERNAL_NOTIFY_RECIPIENTS there). So a
// leaked secret cannot reach anyone else.
//
// Optional, like email:
//   TEAMLIFE_NOTIFY_SECRET  the shared secret (32+ characters); unset = off
//   TEAMLIFE_NOTIFY_URL     defaults to team.bitroot.club's route
//   NOTIFY_TO               comma-separated emails; unset = everyone TeamLife allows
//   BITPANEL_URL            when set, tapping the alert opens the Activity page
//
// Messages carry an action and an app name only, never a secret.

const DEFAULT_URL = 'https://team.bitroot.club/api/notifications/external';

export function notifyConfigured(): boolean {
  return (process.env.TEAMLIFE_NOTIFY_SECRET ?? '').length >= 32;
}

function target(): string {
  const u = process.env.TEAMLIFE_NOTIFY_URL || DEFAULT_URL;
  // The secret goes in a header, so it must never travel over plain http.
  if (!/^https:\/\//.test(u)) throw new Error('TEAMLIFE_NOTIFY_URL must be https');
  return u;
}

export async function notify(opts: {
  title: string;
  message: string;
  urgent?: boolean;
}): Promise<{ ok: boolean; message: string }> {
  if (!notifyConfigured()) return { ok: false, message: 'TEAMLIFE_NOTIFY_SECRET is not set' };
  const to = (process.env.NOTIFY_TO ?? '')
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean);
  const base = process.env.BITPANEL_URL?.replace(/\/+$/, '');
  try {
    const res = await fetch(target(), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.TEAMLIFE_NOTIFY_SECRET}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: opts.title.slice(0, 100),
        body: opts.message.slice(0, 500),
        ...(base && /^https:\/\//.test(base) ? { url: `${base}/dashboard/activity` } : {}),
        // One tag per kind, so a new alert replaces the last on the phone
        // instead of stacking.
        tag: opts.urgent ? 'bitpanel-approval' : 'bitpanel',
        ...(to.length ? { to } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => null)) as { sent?: number; error?: string } | null;
    if (!res.ok) return { ok: false, message: `TeamLife: ${data?.error ?? `HTTP ${res.status}`}` };
    // 200 with nothing sent means no phone is signed in to TeamLife for the
    // recipient. Saying "sent" there would hide exactly that.
    return data?.sent
      ? { ok: true, message: `sent to ${data.sent} device${data.sent > 1 ? 's' : ''}` }
      : { ok: false, message: 'TeamLife found no signed-in phone for the recipient' };
  } catch (e) {
    return { ok: false, message: `TeamLife: ${(e as Error).message}` };
  }
}
