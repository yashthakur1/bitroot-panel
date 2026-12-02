import { NextRequest, NextResponse } from 'next/server';
import { run } from '@/lib/runner';
import { assertName, ValidationError } from '@/lib/validate';
import { parseReleases, RELEASE_ID } from '@/lib/releases';

// Zero-downtime releases for one service (see "zero-downtime releases" in
// server-scripts/project). GET reports the mode and the builds kept on disk;
// POST turns the mode on or off, or rolls back to a kept build. Rolling back
// starts the kept build beside the live one and switches nginx only once it
// answers, so it never takes the service down; it does not build anything.

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ name: string }> },
) {
  try {
    const name = assertName((await params).name);
    const [status, list] = await Promise.all([
      run(`project zero-downtime ${name} status`, 15_000),
      run(`project releases ${name}`, 15_000),
    ]);
    const enabled = status.ok && status.output.startsWith('on');
    return NextResponse.json({
      enabled,
      status: status.output,
      releases: enabled ? parseReleases(list.output) : [],
    });
  } catch (e) {
    const code = e instanceof ValidationError ? 400 : 500;
    return NextResponse.json({ error: (e as Error).message }, { status: code });
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ name: string }> },
) {
  try {
    const name = assertName((await params).name);
    const body = await req.json();
    let cmd: string;
    let timeout = 60_000;
    if (body.action === 'enable') {
      cmd = `project zero-downtime ${name} on`;
    } else if (body.action === 'disable') {
      cmd = `project zero-downtime ${name} off`;
      timeout = 120_000;
    } else if (body.action === 'rollback') {
      if (typeof body.id !== 'string' || !RELEASE_ID.test(body.id)) {
        throw new ValidationError('invalid release id');
      }
      cmd = `project rollback ${name} ${body.id}`;
      timeout = 300_000;
    } else {
      throw new ValidationError('unknown action');
    }
    const r = await run(cmd, timeout);
    return NextResponse.json({ ok: r.ok, output: r.output }, { status: r.ok ? 200 : 500 });
  } catch (e) {
    const code = e instanceof ValidationError ? 400 : 500;
    return NextResponse.json({ error: (e as Error).message }, { status: code });
  }
}
