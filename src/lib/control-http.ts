import { NextResponse } from 'next/server';
import { ForbiddenError } from './current-user';
import { ControlError } from './control';

/** One error shape for the control routes, safe to show a caller. */
export function controlFail(e: unknown) {
  if (e instanceof ControlError) return NextResponse.json({ error: e.message }, { status: e.status });
  if (e instanceof ForbiddenError) return NextResponse.json({ error: e.message }, { status: 403 });
  if (e instanceof SyntaxError) return NextResponse.json({ error: 'body must be JSON' }, { status: 400 });
  console.error(e);
  return NextResponse.json({ error: 'internal error' }, { status: 500 });
}
