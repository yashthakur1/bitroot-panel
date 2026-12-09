import { NextRequest, NextResponse } from 'next/server';
import { bpFail, requireCaller } from '@/lib/bp-http';
import { RESERVED } from '@/lib/bp-spec';
import { ControlError } from '@/lib/control';
import { run } from '@/lib/runner';
import { assertName, shq } from '@/lib/validate';

export const dynamic = 'force-dynamic';

// bitp deploy-key: the public half of the app's own ssh key, made once. Added to
// a private repo as a read-only deploy key, it lets this server clone and pull
// that one repo. The private half never leaves the server.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  try {
    await requireCaller();
    const name = assertName((await params).name);
    if (RESERVED.has(name)) throw new ControlError(`${name} is part of the server itself; bitp cannot manage it`);
    const r = await run(`project deploy-key ${shq(name)} 2>&1`, 30_000);
    const key = r.output.trim().split('\n').pop() ?? '';
    if (!r.ok || !/^ssh-ed25519 [A-Za-z0-9+/=]+ \S+$/.test(key)) {
      return NextResponse.json({ error: 'could not make a deploy key' }, { status: 500 });
    }
    return NextResponse.json({ publicKey: key });
  } catch (e) {
    return bpFail(e);
  }
}
