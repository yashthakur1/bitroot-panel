import { NextResponse } from 'next/server';
import { caller } from '@/lib/current-user';
import { getToken } from '@/lib/control';

export const dynamic = 'force-dynamic';

// The first thing `bitp` asks: does this token work, and who does it act as.
export async function GET() {
  const c = await caller();
  if (!c) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const t = c.tokenId ? getToken(c.tokenId) : null;
  return NextResponse.json({
    actor: c.actor,
    agent: c.agent,
    token: t ? { id: t.id, name: t.name, kind: t.kind, owner: t.owner, expiresAt: t.expiresAt } : null,
  });
}
