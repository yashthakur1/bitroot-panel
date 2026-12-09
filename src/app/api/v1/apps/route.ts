import { NextResponse } from 'next/server';
import { listAppOwners } from '@/lib/control';
import { bpFail, requireCaller } from '@/lib/bp-http';
import { parsePm2Json } from '@/lib/ports';
import { run } from '@/lib/runner';

export const dynamic = 'force-dynamic';

// bitp status with no app: every app pm2 runs, with its owner.
export async function GET() {
  try {
    await requireCaller();
    const owners = new Map(listAppOwners().map((o) => [o.name, o.owner]));
    const r = await run('pm2 jlist 2>/dev/null', 30_000);
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const apps = parsePm2Json(r.output).map((p: any) => ({
      name: p.name as string,
      status: p.pm2_env?.status ?? 'unknown',
      owner: owners.get(p.name) ?? null,
    }));
    return NextResponse.json({ apps });
  } catch (e) {
    return bpFail(e);
  }
}
