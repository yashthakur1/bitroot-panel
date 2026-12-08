import { NextRequest, NextResponse } from 'next/server';
import { requirePerson } from '@/lib/current-user';
import { ControlError, createToken, getToken, listTokens, revokeToken } from '@/lib/control';
import { controlFail } from '@/lib/control-http';

export const dynamic = 'force-dynamic';

// Tokens are managed by people only. A superadmin sees and can revoke every
// token; anyone else, their own.

export async function GET() {
  try {
    const me = await requirePerson();
    const all = me.role === 'superadmin';
    return NextResponse.json({ tokens: listTokens(all ? undefined : me.email), me: me.email });
  } catch (e) {
    return controlFail(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const me = await requirePerson();
    const body = await req.json();
    const kind = body.kind === 'agent' ? 'agent' : body.kind === 'personal' ? 'personal' : null;
    if (!kind) throw new ControlError('kind must be personal or agent');
    const { token, secret } = createToken({
      name: String(body.name ?? ''),
      kind,
      owner: me.email,
      days: Number(body.days ?? 90),
    });
    // The secret is in this response and nowhere else, ever.
    return NextResponse.json({ token, secret }, { status: 201 });
  } catch (e) {
    return controlFail(e);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const me = await requirePerson();
    const t = getToken(req.nextUrl.searchParams.get('id') ?? '');
    if (!t) throw new ControlError('no such token', 404);
    if (t.owner !== me.email && me.role !== 'superadmin') {
      throw new ControlError('you can revoke only your own tokens', 403);
    }
    revokeToken(t.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return controlFail(e);
  }
}
