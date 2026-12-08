import { NextRequest, NextResponse } from 'next/server';
import { requirePerson } from '@/lib/current-user';
import { ControlError, decideApproval, getApproval, getToken, listApprovals } from '@/lib/control';
import { controlFail } from '@/lib/control-http';
import { notify, notifyConfigured } from '@/lib/notify';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requirePerson();
    return NextResponse.json({ approvals: listApprovals(50), notify: notifyConfigured() });
  } catch (e) {
    return controlFail(e);
  }
}

// Decided by a person: a superadmin, or the person whose agent asked. Agent
// tokens cannot reach this route at all (they are held to /api/v1/), and
// decideApproval refuses an agent identity as well.
export async function POST(req: NextRequest) {
  try {
    const me = await requirePerson();
    const body = await req.json();

    if (body.action === 'test-notify') {
      const r = await notify({ title: 'BitPanel test', message: `Sent by ${me.email}. Agent approvals will arrive like this.` });
      return NextResponse.json(r, { status: r.ok ? 200 : 502 });
    }

    const a = getApproval(String(body.id ?? ''));
    if (!a) throw new ControlError('no such approval', 404);
    const owner = a.tokenId ? getToken(a.tokenId)?.owner : null;
    if (me.role !== 'superadmin' && owner !== me.email) {
      throw new ControlError('only a superadmin or the agent’s owner can decide this', 403);
    }
    if (body.decision !== 'approve' && body.decision !== 'reject') {
      throw new ControlError('decision must be approve or reject');
    }
    return NextResponse.json({ approval: decideApproval(a.id, body.decision === 'approve', me.email) });
  } catch (e) {
    return controlFail(e);
  }
}
