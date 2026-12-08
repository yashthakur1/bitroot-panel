// What `bp up` would change, worked out from the wanted state (bitpanel.json)
// and what the server has now. Pure, so every rule here is tested without a
// server; bp-state.ts reads the real state and bp-apply.ts carries a plan out.

import { createHash } from 'node:crypto';
import { isAgent } from './control';
import type { BpSpec } from './bp-spec';

export interface AppState {
  exists: boolean;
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
  /** Secret values set with bp env set before the app existed. */
  pendingSecrets: string[];
  liveCommit: string | null;
}

export type Step =
  | { kind: 'create'; text: string; source: string; port: number | 'auto'; branch: string; public: boolean }
  | { kind: 'settings'; text: string; root: string; build: string; start: string }
  | { kind: 'releases'; text: string; on: boolean }
  | { kind: 'env'; text: string; keys: string[] }
  | { kind: 'deploy'; text: string; commit: string };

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
  return owner ?? 'nobody recorded (made before bp)';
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
        'Changing the source is not supported by bp yet; use the same source, or pick another name.',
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
    blockers.push(`${spec.name} runs on port ${state.port}; changing the port is not supported by bp yet. Use "port": "auto" or ${state.port}.`);
  }

  if (state.releases !== spec.releases) {
    steps.push({ kind: 'releases', text: `zero-downtime releases ${spec.releases ? 'on' : 'off'}`, on: spec.releases });
  }

  const changed = Object.keys(spec.env).filter((k) => state.env[k] !== spec.env[k]);
  if (changed.length) steps.push({ kind: 'env', text: `set env ${changed.join(', ')}`, keys: changed });

  const missing = spec.secrets.filter((k) => !(k in state.env) && !state.pendingSecrets.includes(k));
  for (const k of missing) blockers.push(`secret ${k} is not set. Run: bp env set ${k}`);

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
