import { NextRequest, NextResponse } from 'next/server';
import { requirePerson } from '@/lib/current-user';
import { listAudit } from '@/lib/control';
import { controlFail } from '@/lib/control-http';

export const dynamic = 'force-dynamic';

// A superadmin reads everything; anyone else, what they did themselves.
export async function GET(req: NextRequest) {
  try {
    const me = await requirePerson();
    const limit = Number(req.nextUrl.searchParams.get('limit') ?? 100);
    const asked = req.nextUrl.searchParams.get('actor') ?? undefined;
    const actor = me.role === 'superadmin' ? asked : me.email;
    return NextResponse.json({ entries: listAudit({ limit, actor }) });
  } catch (e) {
    return controlFail(e);
  }
}
