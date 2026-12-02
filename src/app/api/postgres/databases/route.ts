import { NextRequest, NextResponse } from 'next/server';
import { createDatabase, dropDatabase, assertLocale, assertPgName } from '@/lib/postgres';
import { recordResidue } from '@/lib/residue';
import { body, pgError } from '@/lib/postgres-http';

export async function POST(req: NextRequest) {
  try {
    const b = await body(req);
    const name = assertPgName(b.name, 'database name');
    const locale = b.locale ? assertLocale(b.locale) : undefined;
    // The owner's connection string is returned once here; the panel can show it
    // again later from its 0600 credentials file.
    const url = await createDatabase(name, locale);
    return NextResponse.json({ ok: true, name, url });
  } catch (e) {
    return pgError(e);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const name = assertPgName(req.nextUrl.searchParams.get('name'), 'database name');
    if (req.nextUrl.searchParams.get('confirm') !== name) {
      return NextResponse.json({ error: 'type the database name to confirm' }, { status: 400 });
    }
    const finalBackup = await dropDatabase(name);
    await recordResidue([
      {
        action: `dropped PostgreSQL database ${name}`,
        kind: 'data',
        what: `final backup ${finalBackup}`,
        target: finalBackup,
        hint: 'Kept so the drop can be undone with Restore. Delete the file once you are sure.',
      },
    ]);
    return NextResponse.json({ ok: true, finalBackup });
  } catch (e) {
    return pgError(e);
  }
}
