import { NextRequest, NextResponse } from 'next/server';
import { run } from '@/lib/runner';
import { shq } from '@/lib/validate';
import { assertLocale, assertPgName, listBackups, refreshGrants, restoreAsNew } from '@/lib/postgres';
import { body, pgError } from '@/lib/postgres-http';

export async function GET() {
  try {
    return NextResponse.json({ backups: await listBackups() });
  } catch (e) {
    return pgError(e);
  }
}

// { action: "run", db? }            back up one database, or all of them
// { action: "restore", db, file, target }
//                                   load a backup into a NEW database; never over a live one
export async function POST(req: NextRequest) {
  try {
    const b = await body(req);
    if (b.action === 'run') {
      const db = b.db ? assertPgName(b.db, 'database name') : '';
      const r = await run(`postgres backup ${db ? shq(db) : ''}`, 60 * 60_000);
      if (!r.ok) return NextResponse.json({ error: r.output.trim() || 'backup failed' }, { status: 500 });
      return NextResponse.json({ ok: true, output: r.output.trim() });
    }
    if (b.action === 'restore') {
      if (typeof b.db !== 'string' || typeof b.file !== 'string') {
        return NextResponse.json({ error: 'db and file are required' }, { status: 400 });
      }
      const target = assertPgName(b.target, 'target database name');
      const locale = b.locale ? assertLocale(b.locale) : undefined;
      const url = await restoreAsNew(b.db, b.file, target, locale);
      await refreshGrants(target);
      return NextResponse.json({ ok: true, target, url });
    }
    return NextResponse.json({ error: 'action must be run or restore' }, { status: 400 });
  } catch (e) {
    return pgError(e);
  }
}
