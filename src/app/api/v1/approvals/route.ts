import { NextRequest, NextResponse } from 'next/server';
import { caller } from '@/lib/current-user';
import { requestApproval } from '@/lib/control';
import { controlFail } from '@/lib/control-http';
import { sendToTeamlife } from '@/lib/teamlife';

export const dynamic = 'force-dynamic';

// An agent asks to do something risky. The answer comes later, from a person,
// and the agent polls GET /api/v1/approvals/<id> until it does.
export async function POST(req: NextRequest) {
  try {
    const c = await caller();
    if (!c) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    const body = await req.json();
    const a = requestApproval({
      actor: c.actor,
      tokenId: c.tokenId,
      action: String(body.action ?? ''),
      target: String(body.target ?? ''),
      summary: String(body.summary ?? ''),
    });
    // The request stands whether or not TeamLife gets it; the panel's
    // Activity page lists it either way.
    const sent = await sendToTeamlife(a);
    const base = process.env.BITPANEL_URL?.replace(/\/+$/, '');
    return NextResponse.json(
      {
        approval: a,
        teamlife: sent.ok,
        // For the agent to show the person it is talking to.
        approveAt: base ? `${base}/dashboard/activity` : '/dashboard/activity',
      },
      { status: 201 },
    );
  } catch (e) {
    return controlFail(e);
  }
}
