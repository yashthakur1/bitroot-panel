// Bearer tokens at the door. Kept apart from middleware.ts so the rules can be
// tested without a Next request.

import { actorOf, verifyToken } from './control';
import { getUser } from './users';

export const AGENT_PREFIX = '/api/v1/';

export type Gate =
  | { kind: 'none' }
  | { kind: 'deny'; status: 401 | 403; error: string }
  | { kind: 'allow'; actor: string; tokenId: string };

/** What a request's Authorization header says, if it carries a BitPanel token. */
export function tokenGate(headers: Headers, pathname: string): Gate {
  const m = /^Bearer (bp_\S+)$/.exec(headers.get('authorization') ?? '');
  if (!m) return { kind: 'none' };

  const t = verifyToken(m[1]);
  // One answer for every way a token can be bad: which one it was tells a
  // caller nothing they should learn.
  if (!t) return { kind: 'deny', status: 401, error: 'token is not valid, or has expired or been revoked' };

  // The owner is checked on every request, so disabling a person stops their
  // tokens and their agents' tokens at once.
  const owner = getUser(t.owner);
  if (!owner || owner.disabledAt) return { kind: 'deny', status: 401, error: 'the owner of this token is disabled' };

  if (t.kind === 'agent') {
    // Agents run on this machine. One arriving through the tunnel means the
    // token left it, and it is refused even though it is valid.
    if (headers.get('cf-connecting-ip')) {
      return { kind: 'deny', status: 403, error: 'agent tokens work only from this machine' };
    }
    // Deny by default: an agent gets the narrow API made for it, not every
    // route a person can use.
    if (!pathname.startsWith(AGENT_PREFIX)) {
      return { kind: 'deny', status: 403, error: `agent tokens may only call ${AGENT_PREFIX}` };
    }
  }
  return { kind: 'allow', actor: actorOf(t), tokenId: t.id };
}

/** For the log: where a request came from, as far as the panel can tell. */
export function clientIp(headers: Headers): string {
  return (
    headers.get('cf-connecting-ip') ??
    headers.get('x-forwarded-for')?.split(',')[0].trim() ??
    'local'
  );
}
