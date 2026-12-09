import { NextResponse } from 'next/server';
import { approvalRequired, bpFail, requireCaller, spendApproval } from '@/lib/bp-http';
import { removeApproval } from '@/lib/bp-ops';
import { RESERVED } from '@/lib/bp-spec';
import { audit, ControlError, forgetAppOwner } from '@/lib/control';
import { listDomains, releaseDomainDns, removeDomain, syncSite } from '@/lib/custom-domains';
import { readAppState, toolFor } from '@/lib/bp-state';
import { looksSecret } from '@/lib/env';
import { parsePm2Json } from '@/lib/ports';
import { run } from '@/lib/runner';
import { assertName, shq } from '@/lib/validate';

export const dynamic = 'force-dynamic';

// bitp status <app>. Env values are never returned, only key names.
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
      type: s.type,
      owner: s.owner,
      source: s.source,
      port: s.port,
      releases: s.releases,
      commit: s.liveCommit,
      settings: { root: s.root, build: s.build, start: s.start, out: s.out },
      domains: listDomains(name).map((d) => ({ domain: d.domain, active: d.active })),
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

// bitp remove: stop the app and take it off the server: pm2, port, tunnel route,
// custom domains and its owner record. Files, releases and databases are kept,
// so a mistake can be undone by hand. An agent always needs a person for this.
export async function DELETE(req: Request, { params }: { params: Promise<{ name: string }> }) {
  try {
    const c = await requireCaller();
    const name = assertName((await params).name);
    if (RESERVED.has(name)) throw new ControlError(`${name} is part of the server itself; bitp cannot manage it`);
    const body = await req.json().catch(() => ({}));
    const s = await readAppState(name);
    if (!s.exists) return NextResponse.json({ error: `no app called ${name}` }, { status: 404 });

    const approval = removeApproval(name, c.actor, s.owner);
    if (approval && !spendApproval(body.approval, c, approval.action, approval.target)) {
      return approvalRequired(approval);
    }

    const tool = await toolFor(name);
    const r = await run(`${tool} remove ${shq(name)} 2>&1`, 120_000);
    // Kept, but out of the way: bitp tells an app exists by its folder, so a
    // folder left in place would keep the app "alive" and block its name.
    const kept = r.ok
      ? await run(
          `n=${shq(name)}; k="$HOME/apps/.removed/$n-$(date -u +%Y%m%dT%H%M%SZ)"; mkdir -p "$k" && ` +
            (tool === 'static-site'
              ? `{ [ ! -d "$HOME/apps/static/$n" ] || mv "$HOME/apps/static/$n" "$k/site"; }`
              : `{ [ ! -d "$HOME/apps/$n" ] || mv "$HOME/apps/$n" "$k/app"; } && ` +
                `{ [ ! -d "$HOME/apps/.releases/$n" ] || mv "$HOME/apps/.releases/$n" "$k/releases"; } && ` +
                `{ [ ! -f "$HOME/.config/bitroot-panel/projects/$n.conf" ] || mv "$HOME/.config/bitroot-panel/projects/$n.conf" "$k/"; }`) +
            ` && echo "$k"`,
          60_000,
        )
      : null;
    const gone = listDomains(name).map((d) => d.domain);
    for (const d of gone) {
      try { removeDomain(name, d); } catch { /* an apex takes its www with it */ }
    }
    await syncSite(name, 0); // no domains left: drops the route (tunnel block or Traefik file)
    for (const d of gone) await releaseDomainDns(d);
    forgetAppOwner(name);
    audit({ actor: c.actor, tokenId: c.tokenId, method: 'BP-REMOVE', path: `bitp ${name}`, detail: r.ok ? 'removed' : 'remove failed', ip: null });
    const where = kept?.ok ? kept.output.trim().split('\n').pop() : null;
    return NextResponse.json(
      { ok: r.ok, output: r.output, kept: [where ? `files in ${where}` : 'files in ~/apps', 'databases'] },
      { status: r.ok ? 200 : 500 },
    );
  } catch (e) {
    return bpFail(e);
  }
}
