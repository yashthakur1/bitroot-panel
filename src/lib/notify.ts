// Phone alerts through ntfy (https://ntfy.sh): an approval waiting is useless if
// nobody knows it is waiting.
//
// Optional, like email. NTFY_URL is the topic to post to, for example
// https://ntfy.sh/<a long random topic>, or a self-hosted server. A topic on the
// public server is readable by anyone who knows its name, so the name must be
// unguessable, and the messages carry only an action and an app name — never a
// secret. NTFY_TOKEN is sent as a bearer token when the server needs one.
// BITPANEL_URL, when set, makes the alert open the Activity page.

export function notifyConfigured(): boolean {
  return /^https?:\/\/[^/]+\/[A-Za-z0-9_-]{8,}$/.test(process.env.NTFY_URL ?? '');
}

export async function notify(opts: {
  title: string;
  message: string;
  urgent?: boolean;
}): Promise<{ ok: boolean; message: string }> {
  if (!notifyConfigured()) return { ok: false, message: 'NTFY_URL is not set' };
  const headers: Record<string, string> = {
    Title: opts.title.replace(/[^\x20-\x7e]/g, '').slice(0, 120),
    Priority: opts.urgent ? 'high' : 'default',
    Tags: opts.urgent ? 'warning' : 'white_check_mark',
  };
  const base = process.env.BITPANEL_URL?.replace(/\/+$/, '');
  if (base && /^https?:\/\//.test(base)) headers.Click = `${base}/dashboard/activity`;
  if (process.env.NTFY_TOKEN) headers.Authorization = `Bearer ${process.env.NTFY_TOKEN}`;
  try {
    const res = await fetch(process.env.NTFY_URL!, {
      method: 'POST',
      headers,
      body: opts.message.slice(0, 1000),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok ? { ok: true, message: 'sent' } : { ok: false, message: `ntfy: HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, message: `ntfy: ${(e as Error).message}` };
  }
}
