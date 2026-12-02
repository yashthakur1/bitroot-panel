import { NextRequest, NextResponse } from 'next/server';
import { localTunnelId } from '@/lib/cloudflare';
import { publish, realEffects, zoneFor, validateHostname, type VerifyResult } from '@/lib/routes';
import { protectForService } from '@/lib/access';
import { engineStatus, PG_PORT } from '@/lib/postgres';
import { recordResidue } from '@/lib/residue';
import { body, pgError } from '@/lib/postgres-http';
import { lookup } from 'node:dns/promises';

// Reach the cluster from outside without opening a port: a TCP route on this
// machine's tunnel, behind an Access app that admits one service token. That is
// the shape Cloudflare Hyperdrive connects through, and `cloudflared access tcp`
// works with the same token for a human with psql.
//
// The default route verification makes an HTTPS request, which a TCP route can
// never answer, so it is replaced with: DNS resolves, and Postgres is up.
async function verifyTcp(hostname: string): Promise<VerifyResult> {
  const checks = { dns: 'unknown', ingress: 'ok', tunnel: 'unknown', tls: 'skipped', origin: 'unknown' } as VerifyResult['checks'];
  try {
    await lookup(hostname);
    checks.dns = 'ok';
  } catch {
    checks.dns = 'missing';
    return { ok: false, checks, reason: `${hostname} does not resolve yet` };
  }
  const s = await engineStatus();
  checks.origin = s.running ? 'ok' : 'failed';
  checks.tunnel = 'ok';
  return s.running ? { ok: true, checks } : { ok: false, checks, reason: 'PostgreSQL is not running' };
}

export async function POST(req: NextRequest) {
  try {
    const hostname = String((await body(req)).hostname ?? '').trim().toLowerCase();
    validateHostname(hostname);
    const tunnelId = await localTunnelId();
    if (!tunnelId) return NextResponse.json({ error: 'this machine has no Cloudflare tunnel' }, { status: 400 });
    const zone = await zoneFor(hostname, process.env.CF_API_TOKEN ?? '');
    if (!zone) return NextResponse.json({ error: `no Cloudflare zone owns ${hostname}` }, { status: 400 });

    // Access first: a route that exists for even a minute without it is a
    // database reachable by anyone running cloudflared.
    const access = await protectForService(hostname, `postgres ${hostname}`, zone.id);

    const result = await publish(
      { ...realEffects(tunnelId), verify: verifyTcp },
      { hostname, service: `tcp://127.0.0.1:${PG_PORT}`, zone: zone.name },
    );
    if (!result.ok) {
      return NextResponse.json(
        { error: result.reason ?? 'publish failed', accessAppId: access.appId },
        { status: 500 },
      );
    }
    await recordResidue([
      {
        action: `exposed PostgreSQL at ${hostname}`,
        kind: 'config',
        what: `tunnel route + Access app ${access.appId}`,
        target: hostname,
        hint: 'Remove the route on the Tunnel page and the Access app on the IAM page.',
      },
    ]);
    // The secret is shown once. Cloudflare will not reveal it again and the
    // panel does not store it.
    return NextResponse.json({
      ok: true,
      hostname,
      accessClientId: access.clientId,
      accessClientSecret: access.clientSecret,
    });
  } catch (e) {
    return pgError(e);
  }
}
