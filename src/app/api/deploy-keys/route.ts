import { NextRequest, NextResponse } from 'next/server';
import { run } from '@/lib/runner';
import { assertName, ValidationError } from '@/lib/validate';

// A read-only SSH deploy key for one project: the pair is created on the
// server the first time and only the PUBLIC half ever leaves it. Add it to the
// repo (GitHub: Settings → Deploy keys, write access off), then create the
// project with the ssh clone URL and "Use deploy key" on.
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const name = assertName(body.name);
    const r = await run(`project deploy-key ${name}`, 30_000);
    const publicKey = r.output.trim().split('\n').pop() ?? '';
    if (!/^ssh-ed25519 [A-Za-z0-9+/=]+ \S+$/.test(publicKey)) {
      return NextResponse.json({ error: r.output || 'could not create a deploy key' }, { status: 500 });
    }
    return NextResponse.json({ publicKey });
  } catch (e) {
    const status = e instanceof ValidationError ? 400 : 500;
    return NextResponse.json({ error: (e as Error).message }, { status });
  }
}
