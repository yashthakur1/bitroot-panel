// Every port open on this machine, who holds it, and who can reach it.
//
// The idea comes from portracker (github.com/mostafa-wahied/portracker, MIT),
// but none of its code runs here: it wants the host's process namespace,
// SYS_ADMIN and the Docker socket, which is far more than a read-only list
// needs. This reads what the panel's own user can already see, with fixed
// commands that take no input from the request.
//
// What leaves the server is deliberately thin: a process's short name and pid,
// never its command line or environment. Arguments are where tokens end up
// (`--token=...`, a database URL), and pm2's jlist carries every app's whole
// environment, so those are parsed here and dropped.

import { parseIngress, portOf } from './routes';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type Exposure = 'local' | 'tailnet' | 'all' | 'address';

export interface Listener {
  proto: 'tcp' | 'udp';
  /** The address as ss printed it, without the interface suffix. */
  address: string;
  port: number;
  /** Interface named after a %, as in 127.0.0.53%lo. */
  iface: string | null;
  /** Short process names (comm, at most 15 characters) and their pids. */
  procs: Array<{ name: string; pid: number }>;
}

export interface PortRow {
  proto: 'tcp' | 'udp';
  port: number;
  exposure: Exposure;
  /** Every address it listens on, IPv4 and IPv6 merged into one row. */
  addresses: string[];
  /** The panel's name for it: a pm2 app, a registry entry, a container. */
  owner: string | null;
  ownerKind: 'pm2' | 'registry' | 'docker' | 'system' | null;
  process: string | null;
  pid: number | null;
  /** Public hostnames the tunnel sends to this port. */
  hostnames: string[];
}

const SS_LINE = /^(tcp|udp)\s+\S+\s+\d+\s+\d+\s+(\S+)\s+\S+(?:\s+users:\((.*)\))?\s*$/;

/** Splits "addr:port" where addr may be [v6], *, or carry a %iface. */
export function splitLocal(local: string): { address: string; port: number; iface: string | null } | null {
  const i = local.lastIndexOf(':');
  if (i < 0) return null;
  const port = Number(local.slice(i + 1));
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
  let address = local.slice(0, i);
  let iface: string | null = null;
  const pct = address.indexOf('%');
  if (pct >= 0) {
    iface = address.slice(pct + 1) || null;
    address = address.slice(0, pct);
  }
  return { address, port, iface };
}

/** `ss -H -ltnup`: TCP listeners and bound UDP sockets. */
export function parseSs(output: string): Listener[] {
  const out: Listener[] = [];
  for (const raw of output.split('\n')) {
    const m = SS_LINE.exec(raw.trim());
    if (!m) continue;
    const local = splitLocal(m[2]);
    if (!local) continue;
    const procs: Listener['procs'] = [];
    for (const p of (m[3] ?? '').matchAll(/\("((?:[^"\\]|\\.){1,32})",pid=(\d+)/g)) {
      procs.push({ name: p[1].slice(0, 32), pid: Number(p[2]) });
    }
    out.push({ proto: m[1] as 'tcp' | 'udp', ...local, procs });
  }
  return out;
}

export function exposureOf(address: string, iface: string | null): Exposure {
  const a = address.replace(/^\[|\]$/g, '').toLowerCase();
  if (iface === 'lo' || a === '::1' || a.startsWith('127.')) return 'local';
  if (iface?.startsWith('tailscale') || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a) || a.startsWith('fd7a:115c:a1e0:')) {
    return 'tailnet';
  }
  if (a === '*' || a === '0.0.0.0' || a === '::') return 'all';
  return 'address';
}

/** Wider beats narrower when one port listens on several addresses. */
const RANK: Record<Exposure, number> = { local: 0, tailnet: 1, address: 2, all: 3 };

/** `ps -eo pid=,ppid=` -> parent of each pid. */
export function parseParents(output: string): Map<number, number> {
  const parents = new Map<number, number>();
  for (const line of output.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
    if (m) parents.set(Number(m[1]), Number(m[2]));
  }
  return parents;
}

/**
 * pm2 app for a pid: the app's own process or any of its descendants. A Next
 * app listens from next-server, a child of the npm process pm2 started.
 */
export function pm2Owner(pid: number, pm2Pids: Map<number, string>, parents: Map<number, number>): string | null {
  let cur: number | undefined = pid;
  for (let hops = 0; cur && cur > 1 && hops < 12; hops++) {
    const name = pm2Pids.get(cur);
    if (name) return name;
    cur = parents.get(cur);
  }
  return null;
}

/** pid -> app name, and nothing else: jlist also holds each app's environment. */
export function pm2PidMap(apps: any[]): Map<number, string> {
  const map = new Map<number, string>();
  for (const a of apps) {
    const pid = Number(a?.pid);
    if (pid > 0 && typeof a?.name === 'string') map.set(pid, a.name);
  }
  return map;
}

/** `docker ps --format '{{.Names}}|{{.Ports}}'` -> host port -> container. */
export function parseDockerPorts(output: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of output.split('\n')) {
    const [name, ports] = line.split('|');
    if (!name || !ports) continue;
    for (const m of ports.matchAll(/:(\d+)(?:-(\d+))?->\d+(?:-\d+)?\/(tcp|udp)/g)) {
      const from = Number(m[1]);
      const to = m[2] ? Number(m[2]) : from;
      for (let p = from; p <= to && p - from < 1000; p++) map.set(`${m[3]}/${p}`, name.trim());
    }
  }
  return map;
}

/** Names for sockets the panel's user cannot see the owner of. */
const SYSTEM: Record<string, string> = {
  'tcp/22': 'SSH',
  'tcp/53': 'DNS resolver',
  'udp/53': 'DNS resolver',
  'udp/68': 'DHCP client',
  'udp/41641': 'Tailscale',
};

/** A registry entry with a leading underscore is a reserved companion port. */
function registryName(name: string): string {
  return name.startsWith('_') ? name.slice(1) : name;
}

export interface ScanInput {
  ss: string;
  ps: string;
  pm2Apps: any[];
  registry: Record<number, string>;
  docker: string;
  ingress: string;
}

export function buildRows(input: ScanInput): PortRow[] {
  const parents = parseParents(input.ps);
  const pm2Pids = pm2PidMap(input.pm2Apps);
  const docker = parseDockerPorts(input.docker);
  const hostnames = new Map<number, string[]>();
  for (const e of parseIngress(input.ingress)) {
    const p = e.hostname ? portOf(e.service) : null;
    const host = e.hostname?.replace(/^["']|["']$/g, '');
    if (p && host) hostnames.set(p, [...(hostnames.get(p) ?? []), host]);
  }

  const rows = new Map<string, PortRow>();
  for (const l of parseSs(input.ss)) {
    const key = `${l.proto}/${l.port}`;
    const exposure = exposureOf(l.address, l.iface);
    const row =
      rows.get(key) ??
      ({
        proto: l.proto,
        port: l.port,
        exposure,
        addresses: [],
        owner: null,
        ownerKind: null,
        process: null,
        pid: null,
        hostnames: l.proto === 'tcp' ? hostnames.get(l.port) ?? [] : [],
      } satisfies PortRow);
    if (RANK[exposure] > RANK[row.exposure]) row.exposure = exposure;
    const shown = l.iface ? `${l.address}%${l.iface}` : l.address;
    if (!row.addresses.includes(shown)) row.addresses.push(shown);
    const proc = l.procs[0];
    if (proc && !row.process) {
      row.process = proc.name;
      row.pid = proc.pid;
    }
    rows.set(key, row);
  }

  for (const [key, row] of rows) {
    const pm2 = row.pid ? pm2Owner(row.pid, pm2Pids, parents) : null;
    const reg = row.proto === 'tcp' ? input.registry[row.port] : undefined;
    // The registry first: nginx is one pm2 app serving every static site, and
    // the registry is what says which site a port belongs to.
    if (reg) [row.owner, row.ownerKind] = [registryName(reg), 'registry'];
    else if (pm2) [row.owner, row.ownerKind] = [pm2, 'pm2'];
    else if (docker.get(key)) [row.owner, row.ownerKind] = [docker.get(key)!, 'docker'];
    else if (SYSTEM[key]) [row.owner, row.ownerKind] = [SYSTEM[key], 'system'];
    // Root's socket on the tailnet address only: tailscaled (Serve, Funnel,
    // its own peer API). One of the panel's user would have shown a process.
    else if (!row.pid && row.addresses.every((a) => a.endsWith('%tailscale0'))) {
      [row.owner, row.ownerKind] = ['Tailscale', 'system'];
    }
  }

  return [...rows.values()].sort((a, b) => RANK[b.exposure] - RANK[a.exposure] || a.port - b.port || a.proto.localeCompare(b.proto));
}
