import { NextRequest, NextResponse } from 'next/server';
import { bpFail, requireCaller } from '@/lib/bp-http';
import { listAudit } from '@/lib/control';
import { assertName } from '@/lib/validate';

export const dynamic = 'force-dynamic';

// bitp history [app]: the audit log, newest first, optionally for one app.
export async function GET(req: NextRequest) {
  try {
    await requireCaller();
    const app = req.nextUrl.searchParams.get('app');
    const limit = Math.min(Math.max(Number(req.nextUrl.searchParams.get('limit') ?? 50) || 50, 1), 200);
    let entries = listAudit({ limit: app ? 500 : limit });
    if (app) {
      const name = assertName(app);
      const hit = (s: string | null) =>
        !!s && (s === name || s === `bitp ${name}` || s === `bp ${name}` || s.includes(`/apps/${name}/`) || s.endsWith(`/apps/${name}`) || s.includes(` ${name}@`) || s.startsWith(`${name}@`) || s.includes(`/projects/${name}`));
      entries = entries.filter((e) => hit(e.path) || hit(e.detail)).slice(0, limit);
    }
    return NextResponse.json({ entries });
  } catch (e) {
    return bpFail(e);
  }
}
