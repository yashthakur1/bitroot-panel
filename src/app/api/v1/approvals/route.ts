import { NextRequest, NextResponse } from 'next/server';
import { caller } from '@/lib/current-user';
import { requestApproval } from '@/lib/control';
import { controlFail } from '@/lib/control-http';
import { notify } from '@/lib/notify';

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
    // The request stands whether or not the alert gets through; the panel's
    // Activity page lists it either way.
    const sent = await notify({
      title: `Approve: ${a.action} ${a.target}`,
      message: `${a.actor} asks: ${a.summary}\nOpen BitPanel > Activity to approve or reject. Expires in 15 minutes.`,
      urgent: true,
    });
    return NextResponse.json({ approval: a, notified: sent.ok }, { status: 201 });
  } catch (e) {
    return controlFail(e);
  }
}
