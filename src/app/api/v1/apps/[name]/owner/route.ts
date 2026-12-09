import { NextRequest, NextResponse } from 'next/server';
import { bpFail, requireCaller } from '@/lib/bp-http';
import { ControlError, setAppOwner } from '@/lib/control';
import { readAppState } from '@/lib/bp-state';
import { assertName } from '@/lib/validate';

export const dynamic = 'force-dynamic';

// bitp adopt <app> <owner>: a person names who owns an app, for example one an
// agent made before bitp recorded owners. Agents may not: an agent that could
// name itself owner could skip every approval.
export async function POST(req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  try {
    const c = await requireCaller();
    if (c.agent) throw new ControlError('only a person can change who owns an app', 403);
    const name = assertName((await params).name);
    const s = await readAppState(name);
    if (!s.exists) throw new ControlError(`no app called ${name}`, 404);
    const body = await req.json();
    const owner = String(body.owner ?? '');
    setAppOwner(name, owner, c.actor);
    return NextResponse.json({ ok: true, name, owner });
  } catch (e) {
    return bpFail(e);
  }
}
