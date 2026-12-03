// What is true about the machine this panel is running on.
//
// Every "why does it show localhost" bug had the same shape: a value the panel
// could have measured was instead assumed — baked into the browser bundle at
// build time from a string in .env that some other file had to spell the same
// way. `NEXT_PUBLIC_TAILNET_IP` in a component and `NEXT_PUBLIC_TAILNET_HOST` in
// .env never matched, so the panel fell back to 127.0.0.1 and told the operator
// their database was at localhost. Nothing failed. It just quietly lied.
//
// So: measure, do not assume. Every field here is detected from the machine, and
// null means "this machine does not have that" — never a plausible-looking
// default. A caller that gets null must say so rather than print a URL that
// cannot work.

import { run, runCached } from "./runner";
import { dbPath, listUsers, storeInUse } from "./users";

export interface Facts {
  /** MagicDNS name, without the trailing dot. Null when Tailscale is absent. */
  tailnetHost: string | null;
  /**
   * What the tunnel actually serves, hostname and target together.
   *
   * The target matters as much as the name. The Config page used to print
   * `panel.<suffix>` as the panel's own address on the assumption that it is
   * always called "panel" — on a host where the route is `neevpanel` that link
   * was simply wrong. With the target here, a caller can ask which hostname
   * reaches a given port instead of guessing what it is called.
   */
  routes: Array<{ hostname: string; service: string }>;
  /** Just the names, for the common "is this published" check. */
  routedHosts: string[];
  /** Suffix used to build public names for new services. */
  domainSuffix: string | null;
  /** 'android' under Termux, otherwise 'linux'. Decides which probes make sense. */
  platform: "android" | "linux";
  /** True when a tunnel is configured AND connected. */
  tunnelUp: boolean;
  /**
   * How this machine decides who someone is.
   *
   * 'shared' means the single DASHBOARD_PASSWORD is still in use and no action
   * can be attributed to a person. 'accounts' means real per-person logins,
   * stored in SQLite. Measured rather than assumed: the two machines this runs
   * on will not be migrated at the same moment.
   */
  auth: {
    mode: "shared" | "accounts";
    /** The user store's engine and file, for the System view. */
    engine: "node:sqlite";
    store: string;
    users: number;
    /** True when Cloudflare Access identity is verifiable on this machine. */
    accessIdentity: boolean;
  };
}

/** Is this Termux on Android, or an ordinary Linux box? */
async function detectPlatform(): Promise<Facts["platform"]> {
  // getprop exists only on Android. device-info assumed it always did, which is
  // why the Device tab was a column of empty fields on a Linux server.
  const r = await runCached(
    "command -v getprop >/dev/null 2>&1 && echo android || echo linux",
    30_000,
  );
  return r.output.trim() === "android" ? "android" : "linux";
}

/**
 * The tailnet name, from Tailscale itself.
 *
 * Parsed as JSON rather than with a regex: tailscale prints `"DNSName": "…"` with
 * a space after the colon, and the first DNSName in the document belongs to a
 * peer on any host whose own entry is not printed first. The installer got both
 * wrong. Parsed here, not with jq: jq is not on every server, and when it was
 * missing the failed command's error text came back as the "host" and was shown
 * as the site's Tailscale address.
 */
async function detectTailnetHost(): Promise<string | null> {
  const r = await runCached("tailscale status --json 2>/dev/null", 30_000);
  if (!r.ok) return null;
  try {
    const host = String(JSON.parse(r.output)?.Self?.DNSName ?? "").replace(/\.$/, "");
    return /^[a-z0-9.-]+$/i.test(host) ? host : null;
  } catch {
    return null;
  }
}

/**
 * Hostname and target, read from the config the tunnel is actually running.
 *
 * Parsed in awk rather than by grepping for hostname lines alone: an ingress
 * entry is two lines, and the pairing is the useful part. The catch-all entry
 * has a service and no hostname, and is skipped.
 */
async function detectRoutes(): Promise<Facts["routes"]> {
  const r = await runCached(
    `awk '/hostname:/{h=$0; sub(/.*hostname:[[:space:]]*/,"",h)} ` +
      `/service:/{s=$0; sub(/.*service:[[:space:]]*/,"",s); if(h!=""){print h"\\t"s; h=""}}' ` +
      `"$HOME/.cloudflared/config.yml" 2>/dev/null || true`,
    30_000,
  );
  return r.output
    .split("\n")
    .map((l) => l.split("\t"))
    .filter((p) => p.length === 2 && p[0] && p[1])
    .map(([hostname, service]) => ({
      hostname: hostname.trim(),
      service: service.trim(),
    }));
}

/** Connected, not merely configured. A tunnel with no edge connection serves nothing. */
async function detectTunnelUp(): Promise<boolean> {
  const r = await run(
    `pm2 jlist 2>/dev/null | node -e '` +
      `let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{` +
      `try{const a=JSON.parse(s).find(x=>x.name==="cloudflared");` +
      `console.log(a&&a.pm2_env&&a.pm2_env.status==="online"?"up":"down")}` +
      `catch(e){console.log("down")}})'`,
    20_000,
  );
  return r.output.trim() === "up";
}

export async function getFacts(): Promise<Facts> {
  const [tailnetHost, routes, platform, tunnelUp] = await Promise.all([
    detectTailnetHost(),
    detectRoutes(),
    detectPlatform(),
    detectTunnelUp(),
  ]);
  const suffix = process.env.DOMAIN_SUFFIX;
  return {
    tailnetHost,
    routes,
    routedHosts: routes.map((r) => r.hostname),
    // 'example.com' is the installer's placeholder, not a configured domain.
    domainSuffix: suffix && suffix !== "example.com" ? suffix : null,
    platform,
    tunnelUp,
    auth: {
      mode: storeInUse() ? "accounts" : "shared",
      engine: "node:sqlite",
      store: dbPath(),
      users: storeInUse() ? listUsers().length : 0,
      // Both halves are needed: the team names the signing keys, the audience
      // ties a token to this application rather than any app in the team.
      accessIdentity: Boolean(process.env.CF_ACCESS_TEAM && process.env.CF_ACCESS_AUD),
    },
  };
}

/**
 * The public URL for a service, or null.
 *
 * Null when the hostname is not actually routed. The panel used to build this
 * name from the suffix and show it whatever the state of the world, so operators
 * clicked links to hostnames that had never been created — the PocketBase link,
 * the bucket link, and the panel's own address all failed this way.
 */
export function publicUrlFor(name: string, facts: Facts): string | null {
  if (!facts.domainSuffix) return null;
  const host = `${name}.${facts.domainSuffix}`;
  return facts.routedHosts.includes(host) ? `https://${host}` : null;
}

/** The tailnet URL for a local port, or null when there is no tailnet. */
export function tailnetUrlFor(port: number, facts: Facts): string | null {
  return facts.tailnetHost ? `http://${facts.tailnetHost}:${port}` : null;
}

/**
 * Which hostname reaches this local port, if any.
 *
 * Answers "what is this service's public address" by looking it up rather than
 * assuming it is named after the service.
 */
export function hostForPort(port: number, facts: Facts): string | null {
  const hit = facts.routes.find((r) =>
    new RegExp(`:${port}(/|$)`).test(r.service),
  );
  return hit ? hit.hostname : null;
}
