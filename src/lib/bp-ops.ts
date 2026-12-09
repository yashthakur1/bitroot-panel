// The rules for bitp's one-off operations on an app: rollback and remove. Pure,
// so they are tested without a server.

import { isAgent } from './control';
import { needsApproval, ownerLabel } from './bp-plan';

export interface Release {
  id: string;
  current: boolean;
}

const RELEASE_ID = /^[0-9]{8}T[0-9]{6}Z-[0-9a-f]+$/;

/** Parses `project releases` output: one `id|current` or `id|kept` per line, newest first. */
export function parseReleases(output: string): Release[] {
  return output
    .split('\n')
    .map((l) => l.trim().split('|'))
    .filter(([id]) => RELEASE_ID.test(id ?? ''))
    .map(([id, state]) => ({ id, current: state === 'current' }));
}

/**
 * The release a rollback goes to: the one asked for, or the newest one before
 * the live one. Resolved before any approval, so a person approves a real id.
 */
export function rollbackTarget(releases: Release[], wanted?: string): { id: string } | { error: string } {
  if (!releases.length) return { error: 'this app keeps no releases. Rollback needs "releases": true in bitpanel.json' };
  const live = releases.find((r) => r.current);
  if (wanted !== undefined) {
    if (!RELEASE_ID.test(wanted)) return { error: 'that is not a release id; see bitp releases' };
    const r = releases.find((x) => x.id === wanted);
    if (!r) return { error: `release ${wanted} is not kept; see bitp releases` };
    if (r.current) return { error: `${wanted} is already live` };
    return { id: wanted };
  }
  const liveAt = live ? releases.indexOf(live) : -1;
  const before = releases.slice(liveAt + 1).find((r) => !r.current);
  return before ? { id: before.id } : { error: 'there is no earlier release kept' };
}

/** A rollback changes what runs: the same owner rule as bitp up. */
export function rollbackApproval(app: string, id: string, actor: string, owner: string | null) {
  return needsApproval(actor, { exists: true, owner })
    ? {
        action: 'bp-rollback',
        target: `${app}@${id}`,
        summary: `${actor} wants to roll ${app}, owned by ${ownerLabel(owner)}, back to ${id}`,
      }
    : null;
}

/** Removing an app is never free for an agent, not even its own app. */
export function removeApproval(app: string, actor: string, owner: string | null) {
  return isAgent(actor)
    ? {
        action: 'bp-remove',
        target: app,
        summary: `${actor} wants to REMOVE ${app}, owned by ${ownerLabel(owner)}. Files, releases and databases are kept.`,
      }
    : null;
}
