import { NextRequest, NextResponse } from 'next/server';
import { bpFail, requireCaller } from '@/lib/bp-http';
import { run } from '@/lib/runner';
import { assertName, shq } from '@/lib/validate';

export const dynamic = 'force-dynamic';

// bitp logs: the last lines pm2 kept for the app.
export async function GET(req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  try {
    await requireCaller();
    const name = assertName((await params).name);
    const lines = Math.min(Math.max(Number(req.nextUrl.searchParams.get('lines') ?? 100) || 100, 1), 2000);
    const r = await run(`pm2 logs ${shq(name)} --lines ${lines} --nostream --raw 2>&1`, 30_000);
    return NextResponse.json({ ok: r.ok, logs: r.output });
  } catch (e) {
    return bpFail(e);
  }
}
