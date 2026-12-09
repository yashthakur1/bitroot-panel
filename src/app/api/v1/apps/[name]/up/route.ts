import { NextRequest, NextResponse } from 'next/server';
import { approvalRequired, bpFail, requireCaller, spendApproval } from '@/lib/bp-http';
import { applyPlan } from '@/lib/bp-apply';
import { makePlan } from '@/lib/bp-plan';
import { parseSpec } from '@/lib/bp-spec';
import { projectsRoot, readAppState } from '@/lib/bp-state';
import { ControlError } from '@/lib/control';

export const dynamic = 'force-dynamic';

// bitp up: make the server match bitpanel.json. The plan is worked out again
// here rather than trusted from the client, and an approval covers exactly
// the plan it was given for: if anything changed since, it no longer fits.
export async function POST(req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  try {
    const c = await requireCaller();
    const body = await req.json();
    const spec = parseSpec(body.spec, projectsRoot());
    if (spec.name !== (await params).name) throw new ControlError('the name in the path and in bitpanel.json differ');
    const plan = makePlan(spec, await readAppState(spec.name, spec), String(body.commit ?? ''), c.actor);

    if (plan.blockers.length) {
      return NextResponse.json({ error: plan.blockers.join('\n'), plan }, { status: 409 });
    }
    if (!plan.steps.length) return NextResponse.json({ plan, upToDate: true });
    if (plan.approval && !spendApproval(body.approval, c, plan.approval.action, plan.approval.target)) {
      return approvalRequired(plan.approval, { plan });
    }

    return new Response(applyPlan(spec, plan, c), {
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' },
    });
  } catch (e) {
    return bpFail(e);
  }
}
