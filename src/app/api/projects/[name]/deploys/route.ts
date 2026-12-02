import { NextRequest, NextResponse } from 'next/server';
import { run, runStream } from '@/lib/runner';
import { assertName, ValidationError } from '@/lib/validate';
import { DEPLOY_ID, parseDeploys } from '@/lib/deploys';

// Recent web deploys of one service. With ?follow=<id> it streams that
// deploy's log instead, so a page opened (or reloaded) mid-deploy can attach
// to it. Following only reads a log: the deploy itself runs detached on the
// server and is unaffected by this request ending.

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ name: string }> },
) {
  try {
    const name = assertName((await params).name);
    const follow = req.nextUrl.searchParams.get('follow');
    if (follow !== null) {
      if (!DEPLOY_ID.test(follow) || !follow.startsWith(`${name}@`)) {
        throw new ValidationError('invalid deploy id');
      }
      return new Response(runStream(`project deploy-follow '${follow}'`, 1_800_000), {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-cache',
          'X-Accel-Buffering': 'no',
        },
      });
    }
    const r = await run(`project deploys ${name}`, 15_000);
    return NextResponse.json({ deploys: r.ok ? parseDeploys(r.output) : [] });
  } catch (e) {
    const code = e instanceof ValidationError ? 400 : 500;
    return NextResponse.json({ error: (e as Error).message }, { status: code });
  }
}
