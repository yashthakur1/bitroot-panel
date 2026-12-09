// Tokens, the audit log and approvals: who may act on this panel without a
// browser, what everyone did, and which risky actions waited for a person.
//
// They live in the account store (users.db) because each one is about an
// account: a token belongs to a person, an approval is decided by one, and the
// log names them. One file also means one thing to back up.
//
// Two kinds of token:
//  - personal: acts as its owner, on every route the owner can use. For `bitp`
//    on a laptop and for CI.
//  - agent: acts as `agent:<name>`, an identity that is not an account. It may
//    only call /api/v1/, and only from this machine. Anything risky it does
//    waits for its owner to approve it.
//
// Only a SHA-256 of each token is stored. The token is shown once, when it is
// made; a stolen users.db cannot be replayed against the panel.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { db } from './users';

export type TokenKind = 'personal' | 'agent';

export interface Token {
  id: string;
  name: string;
  kind: TokenKind;
  owner: string;
  createdAt: number;
  expiresAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
}

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired' | 'used';

export interface Approval {
  id: string;
  actor: string;
  tokenId: string | null;
  action: string;
  target: string;
  summary: string;
  status: ApprovalStatus;
  createdAt: number;
  decidedAt: number | null;
  decidedBy: string | null;
  /** Until when a pending request can be decided, or an approved one used. */
  deadline: number;
}

export interface AuditEntry {
  id: number;
  at: number;
  actor: string;
  tokenId: string | null;
  method: string;
  path: string;
  detail: string | null;
  ip: string | null;
}

const now = () => Math.floor(Date.now() / 1000);

/** How long a request waits for a decision. */
export const DECIDE_WITHIN = 15 * 60;
/** How long an approval stays usable once given. */
export const USE_WITHIN = 10 * 60;

// The store's handle is replaced in tests, so the tables are created per
// handle rather than once per process.
const ready = new WeakSet<DatabaseSync>();

function store(): DatabaseSync {
  const d = db();
  if (ready.has(d)) return d;
  d.exec(`
    CREATE TABLE IF NOT EXISTS tokens (
      id           TEXT PRIMARY KEY,
      name         TEXT NOT NULL,
      kind         TEXT NOT NULL,
      owner        TEXT NOT NULL,
      hash         TEXT NOT NULL,
      created_at   INTEGER NOT NULL,
      expires_at   INTEGER NOT NULL,
      last_used_at INTEGER,
      revoked_at   INTEGER
    );
    CREATE TABLE IF NOT EXISTS audit (
      id       INTEGER PRIMARY KEY AUTOINCREMENT,
      at       INTEGER NOT NULL,
      actor    TEXT NOT NULL,
      token_id TEXT,
      method   TEXT NOT NULL,
      path     TEXT NOT NULL,
      detail   TEXT,
      ip       TEXT
    );
    CREATE INDEX IF NOT EXISTS audit_at ON audit (at);
    CREATE TABLE IF NOT EXISTS app_owners (
      name       TEXT PRIMARY KEY,
      owner      TEXT NOT NULL,
      set_by     TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS approvals (
      id         TEXT PRIMARY KEY,
      actor      TEXT NOT NULL,
      token_id   TEXT,
      action     TEXT NOT NULL,
      target     TEXT NOT NULL,
      summary    TEXT NOT NULL,
      status     TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      decided_at INTEGER,
      decided_by TEXT,
      deadline   INTEGER NOT NULL
    );
  `);
  ready.add(d);
  return d;
}

export class ControlError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

// ─── tokens ──────────────────────────────────────────────────────────────────

const TOKEN_RE = /^bp_([a-f0-9]{8})_([A-Za-z0-9_-]{43})$/;
export const NAME_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

interface TokenRow {
  id: string;
  name: string;
  kind: string;
  owner: string;
  hash: string;
  created_at: number;
  expires_at: number;
  last_used_at: number | null;
  revoked_at: number | null;
}

function toToken(r: TokenRow): Token {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind === 'agent' ? 'agent' : 'personal',
    owner: r.owner,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    lastUsedAt: r.last_used_at,
    revokedAt: r.revoked_at,
  };
}

/** The identity a token acts as. */
export function actorOf(t: Pick<Token, 'kind' | 'name' | 'owner'>): string {
  return t.kind === 'agent' ? `agent:${t.name}` : t.owner;
}

export function isAgent(actor: string | null | undefined): boolean {
  return Boolean(actor?.startsWith('agent:'));
}

/** Makes a token. The returned secret is the only copy that will ever exist. */
export function createToken(opts: {
  name: string;
  kind: TokenKind;
  owner: string;
  days: number;
}): { token: Token; secret: string } {
  if (!NAME_RE.test(opts.name)) {
    throw new ControlError('name: lowercase letters, digits and dashes, up to 32');
  }
  if (!Number.isInteger(opts.days) || opts.days < 1 || opts.days > 365) {
    throw new ControlError('expiry must be 1 to 365 days');
  }
  // Two live agents with one name would share an identity in the log.
  if (opts.kind === 'agent') {
    const taken = store()
      .prepare(
        "SELECT 1 FROM tokens WHERE kind = 'agent' AND name = ? AND revoked_at IS NULL AND expires_at > ?",
      )
      .get(opts.name, now());
    if (taken) throw new ControlError(`an agent called ${opts.name} already has a live token`, 409);
  }
  const id = randomBytes(4).toString('hex');
  const secret = `bp_${id}_${randomBytes(32).toString('base64url')}`;
  const created = now();
  store()
    .prepare(
      'INSERT INTO tokens (id, name, kind, owner, hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(id, opts.name, opts.kind, opts.owner, sha(secret), created, created + opts.days * 86400);
  return { token: getToken(id)!, secret };
}

export function getToken(id: string): Token | null {
  const r = store().prepare('SELECT * FROM tokens WHERE id = ?').get(id) as TokenRow | undefined;
  return r ? toToken(r) : null;
}

export function listTokens(owner?: string): Token[] {
  const rows = (
    owner
      ? store().prepare('SELECT * FROM tokens WHERE owner = ? ORDER BY created_at DESC').all(owner)
      : store().prepare('SELECT * FROM tokens ORDER BY created_at DESC').all()
  ) as unknown as TokenRow[];
  return rows.map(toToken);
}

export function revokeToken(id: string): void {
  store().prepare('UPDATE tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(now(), id);
}

/**
 * The live token a secret belongs to, or null. Null alike for a malformed,
 * unknown, wrong, revoked or expired one.
 */
export function verifyToken(secret: string): Token | null {
  const m = TOKEN_RE.exec(secret);
  if (!m) return null;
  const r = store().prepare('SELECT * FROM tokens WHERE id = ?').get(m[1]) as TokenRow | undefined;
  if (!r) return null;
  const a = Buffer.from(sha(secret), 'hex');
  const b = Buffer.from(r.hash, 'hex');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const t = now();
  if (r.revoked_at || r.expires_at <= t) return null;
  // At most once a minute: every request writing the file is churn for no news.
  if (!r.last_used_at || t - r.last_used_at >= 60) {
    store().prepare('UPDATE tokens SET last_used_at = ? WHERE id = ?').run(t, r.id);
    r.last_used_at = t;
  }
  return toToken(r);
}

// ─── audit ───────────────────────────────────────────────────────────────────

export function audit(e: Omit<AuditEntry, 'id' | 'at'> & { at?: number }): void {
  store()
    .prepare('INSERT INTO audit (at, actor, token_id, method, path, detail, ip) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(e.at ?? now(), e.actor, e.tokenId, e.method, e.path.slice(0, 300), e.detail?.slice(0, 500) ?? null, e.ip);
}

export function listAudit(opts: { limit?: number; actor?: string } = {}): AuditEntry[] {
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
  const rows = (
    opts.actor
      ? store().prepare('SELECT * FROM audit WHERE actor = ? ORDER BY id DESC LIMIT ?').all(opts.actor, limit)
      : store().prepare('SELECT * FROM audit ORDER BY id DESC LIMIT ?').all(limit)
  ) as unknown as Array<Omit<AuditEntry, 'tokenId'> & { token_id: string | null }>;
  return rows.map(({ token_id, ...r }) => ({ ...r, tokenId: token_id }));
}

// ─── approvals ───────────────────────────────────────────────────────────────

const ACTION_RE = /^[a-z][a-z0-9:-]{0,40}$/;
const TARGET_RE = /^[A-Za-z0-9._@:/-]{1,80}$/;

interface ApprovalRow {
  id: string;
  actor: string;
  token_id: string | null;
  action: string;
  target: string;
  summary: string;
  status: string;
  created_at: number;
  decided_at: number | null;
  decided_by: string | null;
  deadline: number;
}

function toApproval(r: ApprovalRow): Approval {
  // Expiry is worked out on read, so nothing has to sweep the table.
  let status = r.status as ApprovalStatus;
  if ((status === 'pending' || status === 'approved') && r.deadline <= now()) status = 'expired';
  return {
    id: r.id,
    actor: r.actor,
    tokenId: r.token_id,
    action: r.action,
    target: r.target,
    summary: r.summary,
    status,
    createdAt: r.created_at,
    decidedAt: r.decided_at,
    decidedBy: r.decided_by,
    deadline: r.deadline,
  };
}

export function requestApproval(opts: {
  actor: string;
  tokenId: string | null;
  action: string;
  target: string;
  summary: string;
}): Approval {
  if (!ACTION_RE.test(opts.action)) throw new ControlError('invalid action');
  if (!TARGET_RE.test(opts.target)) throw new ControlError('invalid target');
  const summary = opts.summary.trim();
  if (!summary || summary.length > 300) throw new ControlError('summary: 1 to 300 characters');
  const id = randomBytes(6).toString('hex');
  const t = now();
  store()
    .prepare(
      `INSERT INTO approvals (id, actor, token_id, action, target, summary, status, created_at, deadline)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    )
    .run(id, opts.actor, opts.tokenId, opts.action, opts.target, summary, t, t + DECIDE_WITHIN);
  audit({
    actor: opts.actor,
    tokenId: opts.tokenId,
    method: 'ASK',
    path: `${opts.action} ${opts.target}`,
    detail: `approval ${id}: ${summary}`,
    ip: null,
  });
  return getApproval(id)!;
}

export function getApproval(id: string): Approval | null {
  const r = store().prepare('SELECT * FROM approvals WHERE id = ?').get(id) as ApprovalRow | undefined;
  return r ? toApproval(r) : null;
}

export function listApprovals(limit = 50): Approval[] {
  const rows = store()
    .prepare('SELECT * FROM approvals ORDER BY created_at DESC LIMIT ?')
    .all(Math.min(Math.max(limit, 1), 200)) as unknown as ApprovalRow[];
  return rows.map(toApproval);
}

export function decideApproval(id: string, approve: boolean, by: string, via: 'panel' | 'teamlife' = 'panel'): Approval {
  if (isAgent(by)) throw new ControlError('an agent cannot decide approvals', 403);
  const a = getApproval(id);
  if (!a) throw new ControlError('no such approval', 404);
  if (a.status !== 'pending') throw new ControlError(`this request is already ${a.status}`, 409);
  const t = now();
  const r = store()
    .prepare(
      "UPDATE approvals SET status = ?, decided_at = ?, decided_by = ?, deadline = ? WHERE id = ? AND status = 'pending' AND deadline > ?",
    )
    .run(approve ? 'approved' : 'rejected', t, by, approve ? t + USE_WITHIN : a.deadline, id, t);
  // Two deciders at once (a tap here and one in TeamLife): only one changes the row.
  if (r.changes !== 1) throw new ControlError('this request was decided a moment ago', 409);
  audit({
    actor: by,
    tokenId: null,
    method: approve ? 'APPROVE' : 'REJECT',
    path: `${a.action} ${a.target}`,
    detail: `approval ${id} for ${a.actor}${via === 'teamlife' ? ', in TeamLife' : ''}`,
    ip: null,
  });
  return getApproval(id)!;
}

/**
 * Spends an approval. True once, and only for the same actor, action and
 * target that were approved, inside the time it stays valid. An approval to
 * delete one app cannot be spent deleting another.
 *
 * Callers then call reportToTeamlife(id) from teamlife.ts, so TeamLife shows
 * the request as done. (Not called from here: teamlife.ts imports this file.)
 */
export function consumeApproval(id: string, actor: string, action: string, target: string): boolean {
  const a = getApproval(id);
  if (!a || a.status !== 'approved') return false;
  if (a.actor !== actor || a.action !== action || a.target !== target) return false;
  // Conditional on the stored status, so two requests racing for one approval
  // cannot both win.
  const r = store()
    .prepare("UPDATE approvals SET status = 'used' WHERE id = ? AND status = 'approved'")
    .run(id);
  return r.changes === 1;
}

// ─── app owners ──────────────────────────────────────────────────────────────
//
// Who an app belongs to: the actor that created it through bitp, or one a person
// named later (bitp adopt). An agent works freely on its own apps and asks first
// for anyone else's. Apps made before owners were recorded have none, and so
// count as someone else's.

export function appOwner(name: string): string | null {
  const r = store().prepare('SELECT owner FROM app_owners WHERE name = ?').get(name) as { owner: string } | undefined;
  return r?.owner ?? null;
}

export function setAppOwner(name: string, owner: string, setBy: string): void {
  if (!NAME_RE.test(name)) throw new ControlError('invalid app name');
  if (!/^(agent:)?[^\s:]{1,120}$/.test(owner)) throw new ControlError('invalid owner');
  store()
    .prepare(
      `INSERT INTO app_owners (name, owner, set_by, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET owner = excluded.owner, set_by = excluded.set_by`,
    )
    .run(name, owner, setBy, now());
  audit({ actor: setBy, tokenId: null, method: 'OWN', path: name, detail: `owner is now ${owner}`, ip: null });
}

export function forgetAppOwner(name: string): void {
  store().prepare('DELETE FROM app_owners WHERE name = ?').run(name);
}

export function listAppOwners(): Array<{ name: string; owner: string }> {
  return store().prepare('SELECT name, owner FROM app_owners ORDER BY name').all() as Array<{ name: string; owner: string }>;
}
