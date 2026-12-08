import { NextResponse } from 'next/server';
import { run, runCached } from '@/lib/runner';
import { ownedPorts, parsePm2Json } from '@/lib/ports';
import { buildRows } from '@/lib/port-scan';

// Read-only, and nothing from the request reaches a command: there is no
// query, no body and no POST. Stopping a process stays with Services, where
// it is a named app and the action is logged.
export async function GET() {
  const [ss, ps, pm2, conf, docker, ingress] = await Promise.all([
    run('ss -H -ltnup 2>/dev/null', 10_000),
    // pid and parent only: ps's args column is where secrets in argv show up.
    run('ps -eo pid=,ppid= 2>/dev/null', 10_000),
    runCached('pm2 jlist'),
    run('cat "$HOME/bin/ports.conf" 2>/dev/null || true'),
    run("docker ps --format '{{.Names}}|{{.Ports}}' 2>/dev/null || true", 10_000),
    run('cat "$HOME/.cloudflared/config.yml" 2>/dev/null || true'),
  ]);

  if (!ss.ok || !ss.output.trim()) {
    return NextResponse.json({
      available: false,
      error: 'This machine has no `ss`, or it would not list sockets, so ports cannot be read here.',
      rows: [],
    });
  }

  const apps = parsePm2Json(pm2.output);
  const { byPort } = ownedPorts(apps, conf.output, {
    name: 'bitroot-panel',
    port: Number(process.env.PORT),
  });

  const rows = buildRows({
    ss: ss.output,
    ps: ps.output,
    pm2Apps: apps,
    registry: byPort,
    docker: docker.output,
    ingress: ingress.output,
  });

  return NextResponse.json(
    { available: true, rows, scannedAt: new Date().toISOString() },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
