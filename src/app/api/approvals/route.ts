import { NextRequest, NextResponse } from 'next/server';
import { requirePerson } from '@/lib/current-user';
import { ControlError, decideApproval, getApproval, getToken, listApprovals } from '@/lib/control';
import { controlFail } from '@/lib/control-http';
import { approvers, checkTeamlife, pullDecisions, reportToTeamlife, teamlifeConfigured } from '@/lib/teamlife';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requirePerson();
    await pullDecisions();
    return NextResponse.json({
      approvals: listApprovals(50),
      teamlife: { on: teamlifeConfigured(), approvers: approvers().length },
    });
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

    if (body.action === 'check-teamlife') {
      const r = await checkTeamlife();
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
    const decided = decideApproval(a.id, body.decision === 'approve', me.email);
    reportToTeamlife(a.id); // so TeamLife stops offering the buttons
    return NextResponse.json({ approval: decided });
  } catch (e) {
    return controlFail(e);
  }
}
