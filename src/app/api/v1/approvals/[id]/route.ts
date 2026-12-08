import { NextResponse } from 'next/server';
import { caller } from '@/lib/current-user';
import { getApproval } from '@/lib/control';

export const dynamic = 'force-dynamic';

// The requester polls this. An agent sees only its own requests.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await caller();
  if (!c) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const a = getApproval((await params).id);
  if (!a || (c.agent && a.actor !== c.actor)) {
    return NextResponse.json({ error: 'no such approval' }, { status: 404 });
  }
  return NextResponse.json({ approval: a });
}
