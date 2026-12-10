// Custom domains through the Cloudflare Tunnel.
//
// The first version of custom domains served them on the box's public IP:
// an A record to that IP, Traefik on :80/:443, Let's Encrypt. That only works
// when :80/:443 are open to the internet. A BitPanel box usually keeps them
// shut (the panel is Tailscale-only and every public site already comes in
// through cloudflared), so an A record there leads nowhere and the domain
// "waits for DNS" for ever.
//
// Through the tunnel nothing has to be open: one ingress rule per domain sends
// it to the app's port, and a proxied CNAME to <tunnel id>.cfargotunnel.com
// brings the traffic. Cloudflare's edge holds the certificate.
//
// The rules for one site live in one marked block in config.yml, rewritten as
// a whole, so the panel never edits a line it did not write. The block goes
// before the first wildcard or catch-all rule: cloudflared takes the first
// rule that matches.

import { localTunnelId } from './cloudflare';
import { run, runWithInput } from './runner';

export type DomainRoute = 'tunnel' | 'ip';

/**
 * How custom domains reach this box. BITPANEL_DOMAIN_ROUTE decides when set;
 * otherwise a box that runs a named tunnel uses it, and one that does not
 * falls back to its public IP.
 */
export async function domainRoute(): Promise<DomainRoute> {
  const v = process.env.BITPANEL_DOMAIN_ROUTE;
  if (v === 'tunnel' || v === 'ip') return v;
  return (await localTunnelId()) ? 'tunnel' : 'ip';
}

export function tunnelTarget(tunnelId: string): string {
  return `${tunnelId}.cfargotunnel.com`;
}

/** The record name the way a DNS dashboard asks for it: the part before the zone. */
export function recordName(domain: string): string {
  const parts = domain.split('.');
  return parts.length > 2 ? parts.slice(0, -2).join('.') : '@';
}

// ─── config.yml block ───────────────────────────────────────────────────────

const CONFIG = '$HOME/.cloudflared/config.yml';
const MARK = '# bitpanel-domains';

/**
 * config.yml with this site's block replaced by one for `domains` (or removed,
 * when there are none). Pure, so the placement rules are tested without a box.
 */
export function withSiteBlock(config: string, site: string, domains: string[], port: number): string {
  const lines = config.split('\n');
  const begin = `${MARK} ${site} begin`;
  const end = `${MARK} ${site} end`;

  // Out with the old block, remembering where it was: a block that already
  // exists is rewritten in the same place. Re-inserting it at the wildcard
  // swapped the order of two sites' blocks on every sync, so the file always
  // "changed" and cloudflared restarted every five minutes.
  const out: string[] = [];
  let inBlock = false;
  let was = -1;
  let wasIndent = '';
  for (const line of lines) {
    const t = line.trim();
    if (t === begin || t.startsWith(`${begin} `)) {
      inBlock = true;
      if (was < 0) { was = out.length; wasIndent = /^(\s*)/.exec(line)![1]; }
      continue;
    }
    if (inBlock && t === end) { inBlock = false; continue; }
    // A block holds only hostname/service pairs. The panel's route module
    // re-renders ingress and keeps one comment per entry, so an end marker can
    // be lost; then the block ends at the next comment, blank line or
    // catch-all instead of swallowing the rest of the file.
    if (inBlock && (t === '' || t.startsWith('#') || /^-\s+service:/.test(t))) inBlock = false;
    if (!inBlock) out.push(line);
  }
  if (domains.length === 0) return out.join('\n');

  // A new block goes before the first wildcard or catch-all rule, at that
  // rule's indent.
  let at = was;
  let indent = wasIndent;
  if (at < 0) {
    at = out.findIndex((l) =>
      /^\s*-\s+hostname:\s*["']?\*\./.test(l) || /^\s*-\s+service:/.test(l),
    );
    if (at < 0) throw new Error('cloudflared config.yml has no ingress catch-all rule to insert before');
    indent = /^(\s*)/.exec(out[at])![1];
  }
  const block = [
    `${indent}${begin} (managed by BitPanel, do not edit)`,
    ...domains.flatMap((d) => [`${indent}- hostname: ${d}`, `${indent}  service: http://127.0.0.1:${port}`]),
    `${indent}${end}`,
  ];
  out.splice(at, 0, ...block);
  return out.join('\n');
}

/**
 * Writes this site's ingress block. The new file is validated by cloudflared
 * before it replaces the old one, and cloudflared is restarted only when the
 * block really changed: a restart drops every public site for a few seconds,
 * and the domain watcher calls this every five minutes.
 */
export async function writeSiteBlock(site: string, domains: string[], port: number): Promise<{ changed: boolean }> {
  const cur = await run(`cat "${CONFIG}"`, 15_000);
  if (!cur.ok) throw new Error('cannot read ~/.cloudflared/config.yml');
  const next = withSiteBlock(cur.output, site, domains, port);
  if (next === cur.output) return { changed: false };

  const w = await runWithInput(
    't=$(mktemp) && cat > "$t" && ' +
      'if cloudflared tunnel --config "$t" ingress validate >/dev/null 2>&1; then ' +
      `cp "${CONFIG}" "${CONFIG}.bak-bitpanel" && cat "$t" > "${CONFIG}"; rc=$?; else echo "invalid ingress"; rc=1; fi; ` +
      'rm -f "$t"; exit $rc',
    next,
    30_000,
  );
  if (!w.ok) throw new Error(`cloudflared config not changed: ${w.output.trim() || 'write failed'}`);
  // cloudflared exits on SIGHUP and pm2 starts it again with the new rules
  // (the same restart server-scripts/project uses).
  await run('pkill -HUP -x cloudflared 2>/dev/null || true', 10_000);
  return { changed: true };
}

// ─── Cloudflare DNS ─────────────────────────────────────────────────────────
//
// CF_DNS_TOKEN when the box has one (DNS edit on every zone its domains live
// in), else the tunnel zone's CF_API_TOKEN. A domain in a zone neither token
// can see still works: the person adds the CNAME, and the status says so.

function dnsToken(): string {
  return process.env.CF_DNS_TOKEN || process.env.CF_API_TOKEN || '';
}

async function cfApi(path: string, init: RequestInit = {}): Promise<unknown> {
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${dnsToken()}`, 'Content-Type': 'application/json' },
    cache: 'no-store',
  });
  const data = (await res.json().catch(() => null)) as { success?: boolean; result?: unknown; errors?: Array<{ message?: string }> } | null;
  if (!data?.success) throw new Error(data?.errors?.[0]?.message ?? `Cloudflare API HTTP ${res.status}`);
  return data.result;
}

const zoneCache = new Map<string, { id: string; at: number } | null>();

/** The zone a domain lives in, if the token can see it: longest suffix first. */
async function zoneFor(domain: string): Promise<string | null> {
  if (!dnsToken()) return null;
  const labels = domain.split('.');
  for (let i = 0; i <= labels.length - 2; i++) {
    const name = labels.slice(i).join('.');
    const hit = zoneCache.get(name);
    if (hit !== undefined && (hit === null || Date.now() - hit.at < 3_600_000)) {
      if (hit) return hit.id;
      continue;
    }
    const r = (await cfApi(`/zones?name=${encodeURIComponent(name)}`)) as Array<{ id: string }>;
    zoneCache.set(name, r[0] ? { id: r[0].id, at: Date.now() } : null);
    if (r[0]) return r[0].id;
  }
  return null;
}

export type TunnelDns =
  /** A CNAME to this tunnel is there (now or already). */
  | 'valid'
  /** The name has another record: it is someone else's, so it is left alone. */
  | 'conflict'
  /** No token reaches the zone, or Cloudflare did not answer. */
  | 'unknown';

/**
 * Makes sure `domain` has a proxied CNAME to this tunnel. Creates one only
 * when the name has no record at all; never changes or deletes a record the
 * panel did not make.
 */
export async function ensureCname(domain: string, target: string, site: string): Promise<TunnelDns> {
  try {
    const zone = await zoneFor(domain);
    if (!zone) return 'unknown';
    const recs = (await cfApi(`/zones/${zone}/dns_records?name=${encodeURIComponent(domain)}`)) as Array<{ type: string; content: string }>;
    if (recs.length > 0) {
      return recs.some((r) => r.type === 'CNAME' && r.content.toLowerCase() === target) ? 'valid' : 'conflict';
    }
    await cfApi(`/zones/${zone}/dns_records`, {
      method: 'POST',
      body: JSON.stringify({ type: 'CNAME', name: domain, content: target, proxied: true, comment: `BitPanel: ${site}` }),
    });
    return 'valid';
  } catch {
    return 'unknown';
  }
}

/** Deletes the domain's CNAME, but only one that points at this tunnel. */
export async function dropCname(domain: string, target: string): Promise<void> {
  try {
    const zone = await zoneFor(domain);
    if (!zone) return;
    const recs = (await cfApi(`/zones/${zone}/dns_records?name=${encodeURIComponent(domain)}&type=CNAME`)) as Array<{ id: string; content: string }>;
    for (const r of recs) {
      if (r.content.toLowerCase() === target) await cfApi(`/zones/${zone}/dns_records/${r.id}`, { method: 'DELETE' });
    }
  } catch {
    // A record left behind serves nothing once the ingress rule is gone.
  }
}
