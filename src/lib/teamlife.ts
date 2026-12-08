// Approvals through TeamLife: an agent's request shows in the TeamLife app
// (a push, and an Approvals list), and a person can approve it there.
//
// The panel stays the authority. TeamLife never calls the panel: the panel
// sends each request, and fetches decisions only while something is waiting.
// A decision from TeamLife counts only when
//   - the person who made it is on TEAMLIFE_APPROVERS, a list kept HERE;
//   - the request is still pending on the panel (so inside its 15 minutes);
// and it is then applied through the same decideApproval() as a tap on the
// Activity page: one action, one target, spent once.
//
// Settings (.env), all optional; unset = the Activity page only:
//   TEAMLIFE_APPROVALS_KEY   this panel's secret, as TeamLife's
//                            EXTERNAL_APPROVAL_KEYS lists it (32+ characters)
//   TEAMLIFE_APPROVERS       emails whose TeamLife decisions count; unset =
//                            TeamLife only shows requests, nobody decides there
//   TEAMLIFE_APPROVALS_URL   defaults to team.bitroot.club's route
//   BITPANEL_URL             link back to this panel's Activity page

import { decideApproval, getApproval, listApprovals, type Approval } from './control';

const DEFAULT_URL = 'https://team.bitroot.club/api/external/approvals';
const KEY_MIN = 32;

export function teamlifeConfigured(): boolean {
  return (process.env.TEAMLIFE_APPROVALS_KEY ?? '').length >= KEY_MIN;
}

export function approvers(): string[] {
  return (process.env.TEAMLIFE_APPROVERS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => /^[^@\s]+@[^@\s]+$/.test(e));
}

function endpoint(): string {
  const u = process.env.TEAMLIFE_APPROVALS_URL || DEFAULT_URL;
  // The key travels in a header: never over plain http.
  if (!/^https:\/\//.test(u)) throw new Error('TEAMLIFE_APPROVALS_URL must be https');
  return u;
}

async function call(method: 'GET' | 'POST', query = '', body?: unknown): Promise<Response> {
  return fetch(endpoint() + query, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.TEAMLIFE_APPROVALS_KEY}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8_000),
    cache: 'no-store',
  });
}

function payload(a: Approval) {
  const base = process.env.BITPANEL_URL?.replace(/\/+$/, '');
  return {
    id: a.id,
    actor: a.actor,
    action: a.action,
    target: a.target,
    summary: a.summary,
    deadline: new Date(a.deadline * 1000).toISOString(),
    status: a.status,
    ...(a.decidedBy ? { decidedBy: a.decidedBy } : {}),
    ...(base && /^https:\/\//.test(base) ? { panelUrl: `${base}/dashboard/activity` } : {}),
  };
}

/**
 * Tells TeamLife about a request, or what became of it. Best effort: the
 * panel's own state is the truth, and a TeamLife outage must never block or
 * fail an action here. Returns a short note for logs and the UI.
 */
export async function sendToTeamlife(a: Approval): Promise<{ ok: boolean; message: string }> {
  if (!teamlifeConfigured()) return { ok: false, message: 'TeamLife is not set up' };
  try {
    const r = await call('POST', '', payload(a));
    if (r.ok) return { ok: true, message: 'sent to TeamLife' };
    const d = (await r.json().catch(() => null)) as { error?: string } | null;
    return { ok: false, message: `TeamLife: ${d?.error ?? `HTTP ${r.status}`}` };
  } catch (e) {
    return { ok: false, message: `TeamLife: ${(e as Error).message}` };
  }
}

/** Fire and forget, for state changes; failures go to the log. */
export function reportToTeamlife(id: string): void {
  const a = getApproval(id);
  if (!a || !teamlifeConfigured()) return;
  void sendToTeamlife(a).then((r) => {
    if (!r.ok) console.error(`[teamlife] approval ${id}: ${r.message}`);
  });
}

interface Remote {
  id: string;
  status: string;
  decidedBy: string | null;
  decidedVia: string | null;
}

let lastPull = 0;
const PULL_EVERY_MS = 3_000;

/**
 * Fetches TeamLife's view of the requests still pending here, and applies a
 * decision that passes the checks above. Called while someone waits (the
 * agent polling its request, the Activity page open), at most every 3 s.
 */
export async function pullDecisions(now = Date.now()): Promise<number> {
  if (!teamlifeConfigured() || now - lastPull < PULL_EVERY_MS) return 0;
  const pending = listApprovals(50).filter((a) => a.status === 'pending');
  if (!pending.length) return 0;
  lastPull = now;

  let remote: Remote[];
  try {
    const r = await call('GET', `?ids=${pending.map((a) => a.id).join(',')}`);
    if (!r.ok) {
      console.error(`[teamlife] fetching decisions: HTTP ${r.status}`);
      return 0;
    }
    remote = ((await r.json()) as { approvals?: Remote[] }).approvals ?? [];
  } catch (e) {
    console.error(`[teamlife] fetching decisions: ${(e as Error).message}`);
    return 0;
  }

  const allowed = approvers();
  let applied = 0;
  for (const x of remote) {
    if (x.decidedVia !== 'teamlife') continue;
    if (x.status !== 'approved' && x.status !== 'rejected') continue;
    const local = pending.find((a) => a.id === x.id);
    if (!local) continue; // not one of ours, or no longer pending here
    const by = (x.decidedBy ?? '').toLowerCase();
    if (!allowed.includes(by)) {
      console.error(`[teamlife] ignored a decision on ${x.id} by ${by || 'nobody'}: not on TEAMLIFE_APPROVERS`);
      continue;
    }
    try {
      decideApproval(x.id, x.status === 'approved', by, 'teamlife');
      applied++;
    } catch (e) {
      // Decided here in the meantime, or expired: the panel's answer stands.
      console.error(`[teamlife] ${x.id}: ${(e as Error).message}`);
    }
  }
  return applied;
}

/** For the Activity page: is the key accepted? Sends nothing that persists. */
export async function checkTeamlife(): Promise<{ ok: boolean; message: string }> {
  if (!teamlifeConfigured()) return { ok: false, message: 'TEAMLIFE_APPROVALS_KEY is not set' };
  try {
    const r = await call('GET', '?ids=');
    if (r.ok) {
      const n = approvers().length;
      return {
        ok: true,
        message: n
          ? `connected; decisions from ${approvers().join(', ')} count`
          : 'connected; TeamLife shows requests, but TEAMLIFE_APPROVERS is empty, so decide here',
      };
    }
    return { ok: false, message: r.status === 404 ? 'TeamLife does not know this key' : `TeamLife: HTTP ${r.status}` };
  } catch (e) {
    return { ok: false, message: `TeamLife: ${(e as Error).message}` };
  }
}

/** Tests only. */
export function resetPullClock(): void {
  lastPull = 0;
}
