import { NextResponse } from 'next/server';
import { ValidationError } from './validate';

// One error shape for every /api/postgres route: a validation problem is the
// caller's to fix (400); anything else is reported with Postgres's own message,
// which is what an operator needs, and never includes a password because no
// statement the panel builds echoes one back.
export function pgError(e: unknown) {
  const msg = (e as Error)?.message ?? 'failed';
  const status = e instanceof ValidationError ? 400 : 500;
  return NextResponse.json({ error: msg }, { status });
}

export async function body(req: Request): Promise<Record<string, unknown>> {
  return (await req.json().catch(() => ({}))) as Record<string, unknown>;
}
