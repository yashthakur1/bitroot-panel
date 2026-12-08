import { NextResponse } from 'next/server';
import { bpFail, requireCaller } from '@/lib/bp-http';
import { readAppState } from '@/lib/bp-state';
import { looksSecret } from '@/lib/env';
import { parsePm2Json } from '@/lib/ports';
import { run } from '@/lib/runner';
import { assertName } from '@/lib/validate';

export const dynamic = 'force-dynamic';

// bp status <app>. Env values are never returned, only key names.
export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  try {
    await requireCaller();
    const name = assertName((await params).name);
    const s = await readAppState(name);
    const r = await run('pm2 jlist 2>/dev/null', 30_000);
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const p = parsePm2Json(r.output).find((x: any) => x.name === name);
    return NextResponse.json({
      name,
      exists: s.exists,
      owner: s.owner,
      source: s.source,
      port: s.port,
      releases: s.releases,
      commit: s.liveCommit,
      settings: { root: s.root, build: s.build, start: s.start },
      env: Object.keys(s.env).map((key) => ({ key, secret: looksSecret(key) })),
      process: p
        ? {
            status: p.pm2_env?.status ?? 'unknown',
            restarts: p.pm2_env?.restart_time ?? 0,
            uptimeMs: p.pm2_env?.pm_uptime ? Date.now() - p.pm2_env.pm_uptime : 0,
            memoryMb: Math.round((p.monit?.memory ?? 0) / 1048576),
          }
        : null,
    });
  } catch (e) {
    return bpFail(e);
  }
}
