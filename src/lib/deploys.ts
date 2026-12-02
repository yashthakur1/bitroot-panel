// Web deploys, as `project deploys <name>` prints them (id|state, newest first).
// Ids are <service>@<UTC stamp>; state is "running", an exit code, or "lost"
// when the detached runner died without recording one.

export const DEPLOY_ID = /^[A-Za-z0-9_-]{1,40}@\d{8}T\d{6}Z$/;

export type DeployState = 'running' | 'ok' | 'failed' | 'lost';

export interface Deploy {
  id: string;
  state: DeployState;
  /** Exit code once finished. */
  code: number | null;
  /** ISO start time, from the id. */
  startedAt: string;
}

export function parseDeploys(output: string): Deploy[] {
  return output
    .split('\n')
    .map((l) => l.trim().split('|'))
    .filter(([id]) => id && DEPLOY_ID.test(id))
    .map(([id, raw]) => {
      const stamp = id.split('@')[1];
      const startedAt = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`;
      const code = /^\d+$/.test(raw ?? '') ? Number(raw) : null;
      const state: DeployState =
        raw === 'running' ? 'running' : code === 0 ? 'ok' : code === null ? 'lost' : 'failed';
      return { id, state, code, startedAt };
    });
}

/** The id `project deploy-bg` prints on its last line, or null. */
export function startedDeployId(output: string): string | null {
  const last = output.trim().split('\n').pop()?.trim() ?? '';
  return DEPLOY_ID.test(last) ? last : null;
}

/**
 * The panel's own processes. `project deploy-bg` refuses these (the list there
 * is the authority); the page mirrors it only to say so before anyone clicks.
 */
export function isPanelStack(name: string): boolean {
  return /^(bitroot-panel(-.*)?|deploy-webhook|cloudflared|nginx|postgres(-.*)?|pm2-.*|garage|pocketbase)$/.test(name);
}
