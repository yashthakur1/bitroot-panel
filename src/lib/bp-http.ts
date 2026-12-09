// Shared parts of the /api/v1 routes that bitp calls.

import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { caller } from './current-user';
import { consumeApproval, ControlError } from './control';
import { controlFail } from './control-http';
import { EnvFormatError } from './env';
import { reportToTeamlife } from './teamlife';
import { ValidationError } from './validate';

export type Caller = { actor: string; tokenId: string | null; agent: boolean };

export async function requireCaller(): Promise<Caller> {
  const c = await caller();
  if (!c) throw new ControlError('unauthorized', 401);
  return c;
}

/** Errors bitp can show as they are: what was wrong, and what to do. */
export function bpFail(e: unknown) {
  if (e instanceof ValidationError || e instanceof EnvFormatError) {
    return NextResponse.json({ error: e.message }, { status: 400 });
  }
  return controlFail(e);
}

/**
 * The answer when a change needs a person first. bitp asks for the approval
 * itself (POST /api/v1/approvals), waits, and repeats the call with its id.
 */
export function approvalRequired(approval: { action: string; target: string; summary: string }, extra: object = {}) {
  return NextResponse.json(
    { error: 'this change needs approval from a person', approval, ...extra },
    { status: 428 },
  );
}

/** Spends an approval id sent with a retried call. */
export function spendApproval(id: unknown, c: Caller, action: string, target: string): boolean {
  if (typeof id !== 'string' || !/^[a-f0-9]{12}$/.test(id)) return false;
  if (!consumeApproval(id, c.actor, action, target)) return false;
  reportToTeamlife(id);
  return true;
}

/** A short fingerprint of a change, so an approval covers exactly that change. */
export function fingerprint(v: unknown): string {
  return createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 12);
}
