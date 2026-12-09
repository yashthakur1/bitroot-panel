// What `bitp up` would change, worked out from the wanted state (bitpanel.json)
// and what the server has now. Pure, so every rule here is tested without a
// server; bp-state.ts reads the real state and bp-apply.ts carries a plan out.

import { createHash } from 'node:crypto';
import { isAgent } from './control';
import type { BpSpec } from './bp-spec';

export interface AppState {
  exists: boolean;
  /** What the existing app is; null when it does not exist. */
  type: 'service' | 'static' | null;
  /** static only: the build output folder. */
  out: string;
  owner: string | null;
  /** The git remote the app deploys from. */
  source: string | null;
  root: string;
  build: string;
  start: string;
  releases: boolean;
  port: number | null;
  /** Current .env values. Compared here, never sent back to a client. */
  env: Record<string, string>;
  /** Secret values set with bitp env set before the app existed. */
  pendingSecrets: string[];
  liveCommit: string | null;
  /** Whether the panel's PostgreSQL is set up and running. */
  pgReady: boolean;
  /** For each database bitpanel.json lists: does it exist already? */
  databases: Record<string, boolean>;
  /** Custom domains attached now. */
  domains: string[];
  /** Per wanted domain: the DNS record it needs, and whether the panel sets it. */
  domainDns: Record<string, { type: 'A' | 'CNAME'; value: string; auto: boolean }>;
  /** For each domain bitpanel.json lists that another app has: that app. */
  domainTaken: Record<string, string>;
}

export type Step =
  | { kind: 'create'; text: string; source: string; port: number | 'auto'; branch: string; public: boolean }
  | { kind: 'create-static'; text: string; source: string; port: number | 'auto'; branch: string; public: boolean; commit: string }
  | { kind: 'static-settings'; text: string; build?: string; out?: string }
  | { kind: 'settings'; text: string; root: string; build: string; start: string }
  | { kind: 'releases'; text: string; on: boolean }
  | { kind: 'env'; text: string; keys: string[] }
  | { kind: 'database'; text: string; db: string; envKey: string }
  | { kind: 'deploy'; text: string; commit: string }
  | { kind: 'domain'; text: string; domain: string };

export interface Plan {
  app: string;
  steps: Step[];
  /** Problems that stop `up`; each says what to do. */
  blockers: string[];
  /** Approval needed before the steps run, or null. */
  approval: { action: string; target: string; summary: string } | null;
  /** Ties an approval to exactly this plan. */
  hash: string;
}

const short = (c: string | null) => (c ? c.slice(0, 7) : 'nothing');

export function ownerLabel(owner: string | null): string {
  return owner ?? 'nobody recorded (made before bitp)';
}

/**
 * People may change any app their account can reach. An agent may create apps
 * and change its own; anything else waits for a person.
 */
export function needsApproval(actor: string, state: Pick<AppState, 'exists' | 'owner'>): boolean {
  if (!isAgent(actor)) return false;
  if (!state.exists) return false;
  return state.owner !== actor;
}

export function makePlan(spec: BpSpec, state: AppState, commit: string, actor: string): Plan {
  const steps: Step[] = [];
  const blockers: string[] = [];

  if (!/^[0-9a-f]{40}$/.test(commit)) blockers.push('the commit must be a full 40-character hash');

  if (state.exists && state.type && state.type !== spec.type) {
    blockers.push(`${spec.name} is a ${state.type === 'static' ? 'static site' : 'service'} here, not a ${spec.type === 'static' ? 'static site' : 'service'}. Pick another name.`);
  }
  if (spec.type === 'static') staticSteps(spec, state, commit, steps, blockers);
  else serviceSteps(spec, state, commit, steps, blockers);

  // After the deploy, so the app answers by the time a domain points at it.
  // Domains taken out of bitpanel.json stay: removing one is done in the panel.
  for (const d of spec.domains.filter((x) => !state.domains.includes(x))) {
    if (state.domainTaken[d]) {
      blockers.push(`${d} is attached to ${state.domainTaken[d]}. A person can move it in the panel.`);
      continue;
    }
    steps.push({
      kind: 'domain',
      text: `add domain ${d}${dnsNote(d, state.domainDns[d])}`,
      domain: d,
    });
  }

  const hash = createHash('sha256')
    .update(JSON.stringify({ app: spec.name, steps, commit }))
    .digest('hex')
    .slice(0, 12);

  const approval =
    steps.length && needsApproval(actor, state)
      ? {
          action: 'bp-up',
          target: `${spec.name}@${hash}`,
          summary: `${actor} wants to change ${spec.name}, owned by ${ownerLabel(state.owner)}: ${steps.map((s) => s.text).join('; ')}`.slice(0, 300),
        }
      : null;

  return { app: spec.name, steps, blockers, approval, hash };
}

function serviceSteps(spec: BpSpec, state: AppState, commit: string, steps: Step[], blockers: string[]): void {
  if (!state.exists) {
    steps.push({
      kind: 'create',
      text: `create ${spec.name} from ${spec.source}${spec.branch ? ` (${spec.branch})` : ''}, port ${spec.port}, ${spec.public ? 'public' : 'private (Tailscale only)'}`,
      source: spec.source,
      port: spec.port,
      branch: spec.branch,
      public: spec.public,
    });
  } else if (state.source !== spec.source) {
    blockers.push(
      `${spec.name} deploys from ${state.source ?? 'an unknown source'}, not ${spec.source}. ` +
        'Changing the source is not supported by bitp yet; use the same source, or pick another name.',
    );
  }

  const settingsChanged =
    state.exists && (state.root !== spec.root || state.build !== spec.build || state.start !== spec.start);
  if (settingsChanged) {
    const parts: string[] = [];
    if (state.root !== spec.root) parts.push(`root "${state.root}" → "${spec.root}"`);
    if (state.build !== spec.build) parts.push(`build "${state.build}" → "${spec.build}"`);
    if (state.start !== spec.start) parts.push(`start "${state.start}" → "${spec.start}"`);
    steps.push({ kind: 'settings', text: `settings: ${parts.join(', ')}`, root: spec.root, build: spec.build, start: spec.start });
  }
  if (!state.exists && (spec.root || spec.build || spec.start)) {
    // Passed to the create step itself; listed so the plan shows them.
    steps.push({ kind: 'settings', text: `settings: root "${spec.root}", build "${spec.build}", start "${spec.start}"`, root: spec.root, build: spec.build, start: spec.start });
  }

  if (state.exists && spec.port !== 'auto' && state.port !== null && state.port !== spec.port) {
    blockers.push(`${spec.name} runs on port ${state.port}; changing the port is not supported by bitp yet. Use "port": "auto" or ${state.port}.`);
  }

  if (state.releases !== spec.releases) {
    steps.push({ kind: 'releases', text: `zero-downtime releases ${spec.releases ? 'on' : 'off'}`, on: spec.releases });
  }

  const changed = Object.keys(spec.env).filter((k) => state.env[k] !== spec.env[k]);
  if (changed.length) steps.push({ kind: 'env', text: `set env ${changed.join(', ')}`, keys: changed });

  const missing = spec.secrets.filter((k) => !(k in state.env) && !state.pendingSecrets.includes(k));
  for (const k of missing) blockers.push(`secret ${k} is not set. Run: bitp env set ${k}`);

  // A database is made once and then only linked by its env key. bitp never drops
  // one: taking it out of bitpanel.json leaves it, and its data, where it is.
  const newDbs = spec.databases.filter((d) => !(d.envKey in state.env));
  for (const d of newDbs) {
    if (state.databases[d.db]) {
      blockers.push(
        `database ${d.db} exists already, but ${spec.name} has no ${d.envKey}. ` +
          `bitp will not take over a database it did not make for this app; set ${d.envKey} with bitp env set, or ask a person.`,
      );
    } else if (!state.pgReady) {
      blockers.push('PostgreSQL is not set up on this server. A person can set it up in the panel: Databases.');
      break;
    }
  }
  const dbSteps: Step[] = newDbs
    .filter((d) => !state.databases[d.db] && state.pgReady)
    .map((d) => ({ kind: 'database', text: `create database ${d.db} → ${d.envKey}`, db: d.db, envKey: d.envKey }));
  steps.push(...dbSteps);

  if (!state.exists || state.liveCommit !== commit || steps.length) {
    steps.push({
      kind: 'deploy',
      text: state.liveCommit === commit
        ? `redeploy ${short(commit)}`
        : state.liveCommit
          ? `deploy ${short(state.liveCommit)} → ${short(commit)}`
          : `deploy ${short(commit)}`,
      commit,
    });
  }

}

function staticSteps(spec: BpSpec, state: AppState, commit: string, steps: Step[], blockers: string[]): void {
  if (!state.exists) {
    // A static site is built when it is created, from exactly this commit.
    steps.push({
      kind: 'create-static',
      text: `create static site ${spec.name} from ${spec.source}${spec.branch ? ` (${spec.branch})` : ''}, build ${spec.build ? `"${spec.build}"` : 'none'}, serve ${spec.out}/ from ${short(commit)}, port ${spec.port}, ${spec.public ? 'public' : 'private (Tailscale only)'}`,
      source: spec.source,
      port: spec.port,
      branch: spec.branch,
      public: spec.public,
      commit,
    });
    return;
  }
  if (state.source !== spec.source) {
    blockers.push(`${spec.name} builds from ${state.source ?? 'an unknown source'}, not ${spec.source}. Use the same source, or pick another name.`);
  }
  if (spec.port !== 'auto' && state.port !== null && state.port !== spec.port) {
    blockers.push(`${spec.name} is served on port ${state.port}; changing the port is not supported by bitp yet. Use "port": "auto" or ${state.port}.`);
  }
  if (spec.out === '.' && state.out !== '.') {
    blockers.push(`changing the output folder of ${spec.name} to "." (no build) is not supported by bitp; a person can change it in the panel`);
  } else if (state.build !== spec.build || state.out !== spec.out) {
    const parts: string[] = [];
    if (state.build !== spec.build) parts.push(`build "${state.build}" → "${spec.build}"`);
    if (state.out !== spec.out) parts.push(`out "${state.out}" → "${spec.out}"`);
    steps.push({
      kind: 'static-settings',
      text: `settings: ${parts.join(', ')}`,
      ...(state.build !== spec.build ? { build: spec.build } : {}),
      ...(state.out !== spec.out ? { out: spec.out } : {}),
    });
  }
  if (state.liveCommit !== commit || steps.length) {
    steps.push({
      kind: 'deploy',
      text: state.liveCommit === commit ? `rebuild ${short(commit)}` : `build and serve ${short(state.liveCommit)} → ${short(commit)}`,
      commit,
    });
  }
}

function dnsNote(domain: string, r: AppState['domainDns'][string] | undefined): string {
  if (!r) return '';
  const rec = `${r.type} ${domain} → ${r.value}`;
  return r.auto ? ` (DNS: ${rec}, set by the panel)` : ` (DNS: ${r.type === 'A' ? 'A record' : 'CNAME'} ${domain} → ${r.value})`;
}
