import { NextRequest, NextResponse } from 'next/server';
import { bpFail, requireCaller } from '@/lib/bp-http';
import { makePlan } from '@/lib/bp-plan';
import { parseSpec } from '@/lib/bp-spec';
import { projectsRoot, readAppState } from '@/lib/bp-state';
import { ControlError } from '@/lib/control';

export const dynamic = 'force-dynamic';

// bitp up --plan: what would change. Changes nothing, so it is a POST only
// because the spec travels in the body.
export async function POST(req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  try {
    const c = await requireCaller();
    const body = await req.json();
    const spec = parseSpec(body.spec, projectsRoot());
    if (spec.name !== (await params).name) throw new ControlError('the name in the path and in bitpanel.json differ');
    const plan = makePlan(spec, await readAppState(spec.name, spec), String(body.commit ?? ''), c.actor);
    return NextResponse.json({ plan });
  } catch (e) {
    return bpFail(e);
  }
}
