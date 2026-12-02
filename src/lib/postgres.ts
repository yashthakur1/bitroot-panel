import { randomBytes } from 'node:crypto';
import { run, runWithInput } from './runner';
import { shq, ValidationError } from './validate';

// The panel's PostgreSQL engine (server-scripts/postgres).
//
// Division of labour: the script knows paths, binaries and platforms; this
// module knows SQL. Every name that reaches SQL has passed assertPgName and is
// then quoted as an identifier anyway, and every password travels on stdin —
// never in an argv that `ps` can read.
//
// A "database" here is a Postgres database plus an owner role named
// <db>_owner. App users are further login roles granted read or read/write on
// every schema in that one database. Passwords the panel generated are kept in
// one 0600 file so connection strings can be shown again later.

export const PG_PORT = Number(process.env.BITPANEL_PG_PORT ?? 5432);
const CREDS = '"$HOME/apps/postgres/credentials.json"';

export type Access = 'owner' | 'write' | 'read';

const RESERVED = new Set(['postgres', 'template0', 'template1', 'public', 'root', 'admin']);

export function assertPgName(value: unknown, what = 'name'): string {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9_]{1,40}$/.test(value)) {
    throw new ValidationError(
      `${what} must start with a letter and use only lowercase letters, digits or underscores (2-41 chars)`,
    );
  }
  if (RESERVED.has(value) || value.startsWith('pg_')) {
    throw new ValidationError(`"${value}" is reserved by PostgreSQL`);
  }
  return value;
}

/** Quote an identifier. Names are validated first; this is the second wall. */
export function ident(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** Quote a string literal (standard_conforming_strings is on by default). */
export function literal(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export function newPassword(): string {
  // URL-safe so a connection string never needs escaping.
  return randomBytes(24).toString('base64url');
}

export const ownerOf = (db: string) => `${db}_owner`;

export function connectionString(user: string, password: string, db: string, host = '127.0.0.1', port = PG_PORT): string {
  return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${encodeURIComponent(db)}`;
}

// ─── SQL builders (pure, tested) ──────────────────────────────────────────────

/** Runs against the "postgres" database. CREATE DATABASE cannot run in a transaction, so each statement stands alone. */
export function createDatabaseSql(db: string, ownerPassword: string): string {
  const owner = ownerOf(db);
  return [
    `CREATE ROLE ${ident(owner)} LOGIN PASSWORD ${literal(ownerPassword)};`,
    `CREATE DATABASE ${ident(db)} OWNER ${ident(owner)};`,
    // Postgres lets every role connect to every database by default. Here a
    // database is only reachable by roles it was explicitly given.
    `REVOKE ALL ON DATABASE ${ident(db)} FROM PUBLIC;`,
    `GRANT CONNECT, TEMPORARY ON DATABASE ${ident(db)} TO ${ident(owner)};`,
  ].join('\n');
}

/** Grants for an app user, run inside the target database. Covers existing schemas and tables, and tables the owner creates later. */
export function grantSql(db: string, user: string, access: 'read' | 'write'): string {
  const owner = ownerOf(db);
  const tablePrivs = access === 'write' ? 'SELECT, INSERT, UPDATE, DELETE' : 'SELECT';
  const seqPrivs = access === 'write' ? 'USAGE, SELECT' : 'SELECT';
  // format(%I) inside the DO block quotes each schema name it finds.
  return `DO $grant$
DECLARE s text;
BEGIN
  FOR s IN SELECT nspname FROM pg_namespace
           WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema'
  LOOP
    EXECUTE format('GRANT USAGE ON SCHEMA %I TO ${ident(user).replace(/'/g, "''")}', s);
    EXECUTE format('GRANT ${tablePrivs} ON ALL TABLES IN SCHEMA %I TO ${ident(user).replace(/'/g, "''")}', s);
    EXECUTE format('GRANT ${seqPrivs} ON ALL SEQUENCES IN SCHEMA %I TO ${ident(user).replace(/'/g, "''")}', s);
  END LOOP;
END
$grant$;
ALTER DEFAULT PRIVILEGES FOR ROLE ${ident(owner)} GRANT ${tablePrivs} ON TABLES TO ${ident(user)};
ALTER DEFAULT PRIVILEGES FOR ROLE ${ident(owner)} GRANT ${seqPrivs} ON SEQUENCES TO ${ident(user)};`;
}

export function createUserSql(db: string, user: string, password: string): string {
  return [
    `CREATE ROLE ${ident(user)} LOGIN PASSWORD ${literal(password)};`,
    `GRANT CONNECT ON DATABASE ${ident(db)} TO ${ident(user)};`,
  ].join('\n');
}

// ─── engine ──────────────────────────────────────────────────────────────────

export interface EngineStatus {
  installed: boolean;
  version: string;
  major: string;
  initialized: boolean;
  running: boolean;
  port: number;
  bytes: number;
  databases: number;
  connections: number;
  schedule: string;
  offsite: boolean;
  keep: number;
}

export function parseStatus(output: string): EngineStatus {
  const kv = Object.fromEntries(
    output
      .split('\n')
      .map((l) => l.match(/^([a-z_]+)=(.*)$/))
      .filter((m): m is RegExpMatchArray => Boolean(m))
      .map((m) => [m[1], m[2].trim()]),
  );
  return {
    installed: kv.installed === 'yes',
    version: kv.version ?? '',
    major: kv.major ?? '',
    initialized: kv.initialized === 'yes',
    running: kv.running === 'yes',
    port: Number(kv.port) || PG_PORT,
    bytes: Number(kv.bytes) || 0,
    databases: Number(kv.databases) || 0,
    connections: Number(kv.connections) || 0,
    schedule: kv.schedule ?? '',
    offsite: kv.offsite === 'yes',
    keep: Number(kv.keep) || 14,
  };
}

export async function engineStatus(): Promise<EngineStatus> {
  const r = await run('postgres status', 20_000);
  return parseStatus(r.output);
}

/** Run SQL (from stdin) in one database as the cluster superuser. Throws with Postgres's own message on failure. */
export async function sql(db: string, statements: string, timeoutMs = 60_000): Promise<string> {
  const r = await runWithInput(`postgres sql ${shq(db)}`, statements, timeoutMs);
  if (!r.ok) {
    const msg = r.output.match(/ERROR:\s*(.+)/)?.[1] ?? r.output.split('\n').pop() ?? 'query failed';
    throw new Error(msg.trim());
  }
  return r.output;
}

/** A single JSON value produced by the query (wrap results in json_agg). */
export async function sqlJson<T>(db: string, query: string, fallback: T): Promise<T> {
  const out = (await sql(db, query)).trim();
  if (!out) return fallback;
  try {
    return JSON.parse(out) ?? fallback;
  } catch {
    return fallback;
  }
}

// ─── credentials ─────────────────────────────────────────────────────────────

/** db -> user -> { password, access } */
export type CredStore = Record<string, Record<string, { password: string; access: Access }>>;

export async function readCreds(): Promise<CredStore> {
  const r = await run(`cat ${CREDS} 2>/dev/null || echo "{}"`);
  try {
    const parsed = JSON.parse(r.output.trim() || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export async function writeCreds(store: CredStore): Promise<void> {
  // umask before the redirect so the file is never briefly readable by others;
  // contents on stdin so no password is ever in an argv.
  const r = await runWithInput(
    `mkdir -p "$HOME/apps/postgres" && umask 077 && cat > ${CREDS}.tmp && mv ${CREDS}.tmp ${CREDS}`,
    JSON.stringify(store, null, 2),
  );
  if (!r.ok) throw new Error(`could not save credentials: ${r.output || 'write failed'}`);
}

// ─── databases ───────────────────────────────────────────────────────────────

export interface DbUser {
  name: string;
  access: Access | 'other';
  managed: boolean;
}

export interface DbInfo {
  name: string;
  owner: string;
  bytes: number;
  connections: number;
  schemas: string[];
  users: DbUser[];
}

export async function listDatabases(): Promise<DbInfo[]> {
  type Row = { name: string; owner: string; bytes: number; connections: number; roles: string[] | null };
  const rows = await sqlJson<Row[]>(
    'postgres',
    `SELECT coalesce(json_agg(t ORDER BY t.name), '[]') FROM (
       SELECT d.datname AS name,
              pg_get_userbyid(d.datdba) AS owner,
              pg_database_size(d.oid) AS bytes,
              (SELECT count(*) FROM pg_stat_activity a WHERE a.datname = d.datname AND a.backend_type = 'client backend') AS connections,
              (SELECT json_agg(r.rolname ORDER BY r.rolname) FROM pg_roles r
                WHERE r.rolcanlogin AND NOT r.rolsuper
                  AND has_database_privilege(r.oid, d.oid, 'CONNECT')) AS roles
       FROM pg_database d
       WHERE NOT d.datistemplate AND d.datname <> 'postgres'
     ) t;`,
    [],
  );
  const creds = await readCreds();

  return Promise.all(
    rows.map(async (row) => {
      let schemas: string[] = [];
      try {
        schemas = await sqlJson<string[]>(
          row.name,
          `SELECT coalesce(json_agg(nspname ORDER BY nspname), '[]') FROM pg_namespace
            WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema';`,
          [],
        );
      } catch {
        // a database we cannot enter still lists
      }
      const managed = creds[row.name] ?? {};
      const users: DbUser[] = (row.roles ?? []).map((name) => ({
        name,
        access: managed[name]?.access ?? (name === row.owner ? 'owner' : 'other'),
        managed: Boolean(managed[name]),
      }));
      return {
        name: row.name,
        owner: row.owner,
        bytes: Number(row.bytes) || 0,
        connections: Number(row.connections) || 0,
        schemas,
        users,
      };
    }),
  );
}

export async function roleExists(role: string): Promise<boolean> {
  const out = await sql('postgres', `SELECT 1 FROM pg_roles WHERE rolname = ${literal(role)};`);
  return out.trim() === '1';
}

export async function databaseExists(db: string): Promise<boolean> {
  const out = await sql('postgres', `SELECT 1 FROM pg_database WHERE datname = ${literal(db)};`);
  return out.trim() === '1';
}

/** Create a database with its owner role. Returns the owner's connection string. */
export async function createDatabase(db: string): Promise<string> {
  assertPgName(db, 'database name');
  const owner = ownerOf(db);
  if (await databaseExists(db)) throw new ValidationError(`database "${db}" already exists`);
  if (await roleExists(owner)) throw new ValidationError(`role "${owner}" already exists`);

  const password = newPassword();
  await sql('postgres', createDatabaseSql(db, password));
  const store = await readCreds();
  store[db] = { ...(store[db] ?? {}), [owner]: { password, access: 'owner' } };
  await writeCreds(store);
  return connectionString(owner, password, db);
}

export async function createUser(db: string, user: string, access: 'read' | 'write'): Promise<string> {
  assertPgName(db, 'database name');
  assertPgName(user, 'user name');
  if (!(await databaseExists(db))) throw new ValidationError(`no database "${db}"`);
  if (await roleExists(user)) throw new ValidationError(`role "${user}" already exists`);

  const password = newPassword();
  await sql('postgres', createUserSql(db, user, password));
  try {
    await sql(db, grantSql(db, user, access));
  } catch (e) {
    // Don't leave a login role with CONNECT but no grants behind.
    await sql('postgres', `REVOKE ALL ON DATABASE ${ident(db)} FROM ${ident(user)}; DROP ROLE IF EXISTS ${ident(user)};`).catch(() => {});
    throw e;
  }
  const store = await readCreds();
  store[db] = { ...(store[db] ?? {}), [user]: { password, access } };
  await writeCreds(store);
  return connectionString(user, password, db);
}

/** Re-apply a managed user's grants (after a restore or new schemas). */
export async function refreshGrants(db: string): Promise<number> {
  const store = await readCreds();
  let n = 0;
  for (const [user, c] of Object.entries(store[db] ?? {})) {
    if (c.access === 'read' || c.access === 'write') {
      await sql(db, grantSql(db, user, c.access));
      n++;
    }
  }
  return n;
}

export async function resetPassword(db: string, user: string): Promise<string> {
  assertPgName(db, 'database name');
  assertPgName(user, 'user name');
  const store = await readCreds();
  const entry = store[db]?.[user];
  if (!entry) throw new ValidationError(`"${user}" is not a user this panel manages for "${db}"`);
  const password = newPassword();
  await sql('postgres', `ALTER ROLE ${ident(user)} PASSWORD ${literal(password)};`);
  store[db][user] = { ...entry, password };
  await writeCreds(store);
  return connectionString(user, password, db);
}

export async function dropUser(db: string, user: string): Promise<void> {
  assertPgName(db, 'database name');
  assertPgName(user, 'user name');
  if (user === ownerOf(db)) throw new ValidationError('the owner goes with the database — delete the database instead');
  const store = await readCreds();
  if (!store[db]?.[user]) throw new ValidationError(`"${user}" is not a user this panel manages for "${db}"`);
  // DROP OWNED removes the user's grants inside the database; then the role.
  await sql(db, `DROP OWNED BY ${ident(user)};`);
  await sql('postgres', `REVOKE ALL ON DATABASE ${ident(db)} FROM ${ident(user)}; DROP ROLE ${ident(user)};`);
  delete store[db][user];
  await writeCreds(store);
}

/** Back up, then drop the database and every role this panel created for it. Returns the final backup's path. */
export async function dropDatabase(db: string): Promise<string> {
  assertPgName(db, 'database name');
  if (!(await databaseExists(db))) throw new ValidationError(`no database "${db}"`);

  // The final backup is the safety net, so no backup means no drop.
  const b = await run(`postgres backup ${shq(db)}`, 30 * 60_000);
  const path = b.output.match(/^ok \S+ \S+ (\S+)$/m)?.[1];
  if (!b.ok || !path) throw new Error(`final backup failed, nothing was dropped: ${b.output.trim()}`);

  await sql('postgres', `DROP DATABASE ${ident(db)} WITH (FORCE);`, 120_000);
  const store = await readCreds();
  for (const role of Object.keys(store[db] ?? {})) {
    await sql('postgres', `DROP ROLE IF EXISTS ${ident(role)};`).catch(() => {});
  }
  delete store[db];
  await writeCreds(store);
  return path;
}

// ─── backups ─────────────────────────────────────────────────────────────────

export interface BackupFile {
  db: string;
  file: string;
  bytes: number;
  at: string;
}

export const BACKUP_FILE = /^[a-z][a-z0-9_]{0,62}-\d{8}-\d{6}\.dump$/;

export async function listBackups(): Promise<BackupFile[]> {
  const r = await run('postgres backups');
  return r.output
    .split('\n')
    .map((l) => l.split('|'))
    .filter((p) => p.length === 4 && BACKUP_FILE.test(p[1]))
    .map(([db, file, bytes, at]) => ({ db, file, bytes: Number(bytes) || 0, at }))
    .sort((a, b) => b.at.localeCompare(a.at));
}

export function backupPath(db: string, file: string): string {
  assertPgNameLoose(db);
  if (!BACKUP_FILE.test(file) || !file.startsWith(`${db}-`)) throw new ValidationError('invalid backup file');
  return `backups/postgres/${db}/${file}`;
}

// Backups of a database that has since been dropped are still listed and
// restorable, so their names only need to be well-formed, not unreserved.
function assertPgNameLoose(v: string) {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(v)) throw new ValidationError('invalid database name');
}

/** Restore a backup into a brand-new database (never over an existing one). */
export async function restoreAsNew(sourceDb: string, file: string, target: string): Promise<string> {
  const rel = backupPath(sourceDb, file);
  const url = await createDatabase(target);
  const r = await run(
    `postgres restore "$HOME/"${shq(rel)} ${shq(target)} ${shq(ownerOf(target))}`,
    60 * 60_000,
  );
  if (!r.ok) {
    throw new Error(
      `restore failed; "${target}" was created and left in place for inspection: ${r.output.trim().split('\n').slice(-3).join(' ')}`,
    );
  }
  return url;
}

export interface OffsiteConfig {
  endpoint: string;
  bucket: string;
  prefix: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export function offsiteEnv(c: OffsiteConfig): string {
  // Single-quoted for the shell that sources it; a quote inside is escaped.
  const q = (v: string) => `'${v.replace(/'/g, `'\\''`)}'`;
  return [
    `S3_ENDPOINT=${q(c.endpoint)}`,
    `S3_BUCKET=${q(c.bucket)}`,
    `S3_PREFIX=${q(c.prefix)}`,
    `S3_REGION=${q(c.region || 'auto')}`,
    `S3_ACCESS_KEY_ID=${q(c.accessKeyId)}`,
    `S3_SECRET_ACCESS_KEY=${q(c.secretAccessKey)}`,
    '',
  ].join('\n');
}
