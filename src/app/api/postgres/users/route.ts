import { NextRequest, NextResponse } from 'next/server';
import {
  assertPgName,
  connectionString,
  createUser,
  dropUser,
  readCreds,
  resetPassword,
} from '@/lib/postgres';
import { ValidationError } from '@/lib/validate';
import { body, pgError } from '@/lib/postgres-http';

// Show a managed user's connection string. The panel is single-operator and
// already holds these; this only spares re-generating a password to read one.
export async function GET(req: NextRequest) {
  try {
    const db = assertPgName(req.nextUrl.searchParams.get('db'), 'database name');
    const user = assertPgName(req.nextUrl.searchParams.get('user'), 'user name');
    const entry = (await readCreds())[db]?.[user];
    if (!entry) throw new ValidationError(`"${user}" is not a user this panel manages for "${db}"`);
    return NextResponse.json({ url: connectionString(user, entry.password, db) });
  } catch (e) {
    return pgError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const b = await body(req);
    const db = assertPgName(b.db, 'database name');
    const user = assertPgName(b.user, 'user name');
    if (b.access !== 'read' && b.access !== 'write') throw new ValidationError('access must be read or write');
    const url = await createUser(db, user, b.access);
    return NextResponse.json({ ok: true, url });
  } catch (e) {
    return pgError(e);
  }
}

// Rotate a password. Anything using the old one stops connecting.
export async function PATCH(req: NextRequest) {
  try {
    const b = await body(req);
    const url = await resetPassword(assertPgName(b.db, 'database name'), assertPgName(b.user, 'user name'));
    return NextResponse.json({ ok: true, url });
  } catch (e) {
    return pgError(e);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const db = assertPgName(req.nextUrl.searchParams.get('db'), 'database name');
    const user = assertPgName(req.nextUrl.searchParams.get('user'), 'user name');
    await dropUser(db, user);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return pgError(e);
  }
}
