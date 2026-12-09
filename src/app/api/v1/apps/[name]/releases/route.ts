import { NextRequest, NextResponse } from 'next/server';
import { bpFail, requireCaller } from '@/lib/bp-http';
import { parseReleases } from '@/lib/bp-ops';
import { toolFor } from '@/lib/bp-state';
import { run } from '@/lib/runner';
import { assertName, shq } from '@/lib/validate';

export const dynamic = 'force-dynamic';

// bitp releases: the builds kept on disk, newest first, and which one is live.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  try {
    await requireCaller();
    const name = assertName((await params).name);
    const r = await run(`${await toolFor(name)} releases ${shq(name)} 2>/dev/null`, 30_000);
    return NextResponse.json({ releases: parseReleases(r.output) });
  } catch (e) {
    return bpFail(e);
  }
}
