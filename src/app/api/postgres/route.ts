import { NextResponse } from 'next/server';
import { engineStatus, listBackups, listDatabases } from '@/lib/postgres';
import { pgError } from '@/lib/postgres-http';

// Everything the PostgreSQL page shows, in one request.
export async function GET() {
  try {
    const status = await engineStatus();
    const [databases, backups] = await Promise.all([
      status.running ? listDatabases() : Promise.resolve([]),
      listBackups(),
    ]);
    return NextResponse.json({ status, databases, backups });
  } catch (e) {
    return pgError(e);
  }
}
