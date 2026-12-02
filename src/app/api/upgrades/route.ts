import { NextRequest, NextResponse } from 'next/server';
import { run, runStream } from '@/lib/runner';
import { startUpdate, versionInfo } from '@/lib/version';

// One-click upgrades. Strict allowlist — the target picks a fixed command,
// nothing from the request is interpolated. Output streams live to the UI.
const TARGETS: Record<string, { cmd: string; timeoutMs: number }> = {
  pocketbase: { cmd: 'upgrade-pocketbase', timeoutMs: 900_000 },
  termux: { cmd: 'pkg update -y 2>&1 && pkg upgrade -y 2>&1', timeoutMs: 900_000 },
  // pm2 is not here on purpose: see the detached branch in POST.
};

export async function POST(req: NextRequest) {
  const { target } = await req.json().catch(() => ({}));

  // The panel cannot stream its own upgrade: the process writing the response
  // is the one being restarted, so the connection dies partway and the UI is
  // left holding a truncated log with no verdict. It runs detached instead and
  // reports through the update log, which survives the restart.
  if (target === 'panel') {
    const v = await versionInfo(true);
    if (!v.latest || !v.updateAvailable) {
      return NextResponse.json({ error: 'already on the latest release' }, { status: 400 });
    }
    try {
      await startUpdate(v.latest);
      return NextResponse.json({ detached: true, target: v.latest }, { status: 202 });
    } catch (e) {
      return NextResponse.json({ error: (e as Error).message }, { status: 500 });
    }
  }

  // pm2 used to stream from here, which put the upgrade inside the panel's own
  // process tree. `pm2 update` stops every app, the panel with it, and the step
  // meant to bring them back died alongside - on 2026-12-02 that left
  // bitroot-panels with nothing running. server-scripts/pm2-upgrade runs it
  // outside the panel (its own systemd unit, or its own session on Termux),
  // refuses to start when the install cannot succeed, and records a verdict
  // that GET ?status=pm2 reads back after the panel has restarted.
  if (target === 'pm2') {
    const r = await run('pm2-upgrade start 2>&1', 60_000);
    if (!r.ok) {
      return NextResponse.json(
        { error: r.output.trim().replace(/^error: /, '') || 'could not start the pm2 upgrade' },
        { status: 409 },
      );
    }
    return NextResponse.json({ detached: true, target: 'pm2' }, { status: 202 });
  }

  // `pkg` only exists on Termux. Elsewhere this would fail at best, and the
  // page should not offer it at all (the check route reports it unsupported).
  if (target === 'termux' && !(await isTermux())) {
    return NextResponse.json({ error: 'Termux packages only apply on Termux hosts' }, { status: 400 });
  }

  const t = TARGETS[target];
  if (!t) {
    return NextResponse.json({ error: 'unknown upgrade target' }, { status: 400 });
  }
  return new Response(runStream(t.cmd, t.timeoutMs), {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-cache',
      'X-Accel-Buffering': 'no',
    },
  });
}

async function isTermux(): Promise<boolean> {
  const r = await run('command -v pkg >/dev/null 2>&1 && case "$PREFIX" in *com.termux*) echo yes;; esac');
  return r.output.trim() === 'yes';
}

// Progress of a detached upgrade. The log is plain text and the verdict is one
// of running | ok | failed | idle, written by the script itself so it survives
// the panel being restarted underneath it.
export async function GET(req: NextRequest) {
  if (req.nextUrl.searchParams.get('status') !== 'pm2') {
    return NextResponse.json({ error: 'unknown status target' }, { status: 400 });
  }
  const [status, log] = await Promise.all([run('pm2-upgrade status'), run('pm2-upgrade log | tail -200')]);
  return NextResponse.json({ status: status.output.trim() || 'idle', log: log.output });
}
