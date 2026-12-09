import { NextRequest, NextResponse } from 'next/server';
import { approvalRequired, bpFail, requireCaller, spendApproval } from '@/lib/bp-http';
import { parseReleases, rollbackApproval, rollbackTarget } from '@/lib/bp-ops';
import { RESERVED } from '@/lib/bp-spec';
import { toolFor } from '@/lib/bp-state';
import { appOwner, audit, ControlError } from '@/lib/control';
import { run, runStream } from '@/lib/runner';
import { assertName, shq } from '@/lib/validate';

export const dynamic = 'force-dynamic';

// bitp rollback: serve a kept release again. The release is resolved first, so
// an approval names the exact release, not "the one before".
export async function POST(req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  try {
    const c = await requireCaller();
    const name = assertName((await params).name);
    if (RESERVED.has(name)) throw new ControlError(`${name} is part of the server itself; bitp cannot manage it`);
    const body = await req.json().catch(() => ({}));
    const tool = await toolFor(name);
    const releases = parseReleases((await run(`${tool} releases ${shq(name)} 2>/dev/null`, 30_000)).output);
    const t = rollbackTarget(releases, typeof body.release === 'string' ? body.release : undefined);
    if ('error' in t) return NextResponse.json({ error: t.error }, { status: 409 });

    const approval = rollbackApproval(name, t.id, c.actor, appOwner(name));
    if (approval && !spendApproval(body.approval, c, approval.action, approval.target)) {
      return approvalRequired(approval, { release: t.id });
    }
    audit({ actor: c.actor, tokenId: c.tokenId, method: 'BP-ROLLBACK', path: `bitp ${name}`, detail: `to ${t.id}`, ip: null });
    return new Response(runStream(`${tool} rollback ${shq(name)} ${shq(t.id)}`), {
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' },
    });
  } catch (e) {
    return bpFail(e);
  }
}
