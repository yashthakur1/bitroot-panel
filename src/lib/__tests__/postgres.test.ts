// The PostgreSQL module turns operator input into SQL. These pin the two walls
// (name validation, then identifier/literal quoting) and the grant shapes,
// because a mistake there is a privilege bug rather than a visible failure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertLocale,
  assertPassword,
  assertPgName,
  backupPath,
  connectionString,
  createDatabaseSql,
  createUserSql,
  grantSql,
  ident,
  literal,
  newPassword,
  offsiteEnv,
  ownerOf,
  parseStatus,
} from '../postgres';

test('names: lowercase identifiers only, reserved names refused', () => {
  assert.equal(assertPgName('bitroot_prod'), 'bitroot_prod');
  for (const bad of ['', 'a', 'Bitroot', '1db', 'db-name', 'db name', 'db;drop', 'x'.repeat(42), 'postgres', 'template1', 'pg_shadow', 'public']) {
    assert.throws(() => assertPgName(bad), `${bad} should be refused`);
  }
  assert.throws(() => assertPgName(42));
});

test('quoting doubles the quote character', () => {
  assert.equal(ident('a"b'), '"a""b"');
  assert.equal(literal("it's"), "'it''s'");
});

test('passwords are long and URL-safe', () => {
  const p = newPassword();
  assert.ok(p.length >= 32);
  assert.match(p, /^[A-Za-z0-9_-]+$/);
  assert.notEqual(p, newPassword());
});

test('a new database is closed to PUBLIC and owned by its own role', () => {
  const sql = createDatabaseSql('shop', 'pw');
  assert.equal(ownerOf('shop'), 'shop_owner');
  assert.match(sql, /CREATE ROLE "shop_owner" LOGIN PASSWORD 'pw';/);
  assert.match(sql, /CREATE DATABASE "shop" OWNER "shop_owner";/);
  assert.match(sql, /REVOKE ALL ON DATABASE "shop" FROM PUBLIC;/);
});

test('a password containing a quote cannot break out of the literal', () => {
  const sql = createUserSql('shop', 'app', "x'; DROP DATABASE shop; --");
  assert.match(sql, /PASSWORD 'x''; DROP DATABASE shop; --';/);
});

test('read grants are SELECT only; write grants add DML but never DDL', () => {
  const read = grantSql('shop', 'reader', 'read');
  assert.match(read, /GRANT SELECT ON TABLES TO "reader"/);
  assert.doesNotMatch(read, /INSERT|UPDATE|DELETE/);

  const write = grantSql('shop', 'writer', 'write');
  assert.match(write, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "writer"/);
  assert.match(write, /FOR ROLE "shop_owner"/);
  assert.doesNotMatch(write, /CREATE|TRUNCATE|ALL PRIVILEGES/);
});

test('status output parses, with safe defaults for missing keys', () => {
  const s = parseStatus('installed=yes\nversion=18.1\ninitialized=yes\nrunning=no\nport=5433\nbytes=1024\noffsite=yes\nnoise line\n');
  assert.equal(s.installed, true);
  assert.equal(s.running, false);
  assert.equal(s.port, 5433);
  assert.equal(s.bytes, 1024);
  assert.equal(s.offsite, true);
  assert.equal(s.keep, 14);
  assert.equal(parseStatus('').installed, false);
});

test('backup paths cannot escape the backups directory', () => {
  assert.equal(backupPath('shop', 'shop-20261202-033000.dump'), 'backups/postgres/shop/shop-20261202-033000.dump');
  assert.throws(() => backupPath('shop', '../../.ssh/id_rsa'));
  assert.throws(() => backupPath('shop', 'other-20261202-033000.dump'));
  assert.throws(() => backupPath('../x', 'x-20261202-033000.dump'));
});

test('connection strings encode credentials', () => {
  assert.equal(connectionString('u', 'p@ss/w', 'db', 'h', 1), 'postgresql://u:p%40ss%2Fw@h:1/db');
});

test('offsite env quotes values for the shell that sources it', () => {
  const env = offsiteEnv({ endpoint: 'https://x', bucket: 'b', prefix: '', region: '', accessKeyId: "k'1", secretAccessKey: 's' });
  assert.match(env, /S3_ACCESS_KEY_ID='k'\\''1'/);
  assert.match(env, /S3_REGION='auto'/);
});

test('schema-scoped grants touch only the named schemas and set search_path', () => {
  const sql = grantSql('bitroot_prod', 'org_reader', 'read', ['bitroot_org']);
  assert.match(sql, /GRANT USAGE ON SCHEMA "bitroot_org" TO "org_reader";/);
  assert.match(sql, /FOR ROLE "bitroot_prod_owner" IN SCHEMA "bitroot_org" GRANT SELECT ON TABLES TO "org_reader";/);
  assert.match(sql, /ALTER ROLE "org_reader" IN DATABASE "bitroot_prod" SET search_path = "bitroot_org";/);
  assert.doesNotMatch(sql, /DO \$grant\$|bitroot_club/);
  // Default privileges without IN SCHEMA would leak future tables in every schema.
  for (const line of sql.split('\n').filter((l) => l.startsWith('ALTER DEFAULT'))) assert.match(line, /IN SCHEMA/);
  const two = grantSql('d', 'u', 'write', ['a', 'b']);
  assert.doesNotMatch(two, /search_path/);
  assert.throws(() => grantSql('d', 'u', 'read', ['pg_catalog']));
  assert.throws(() => grantSql('d', 'u', 'read', ['x; drop']));
});

test('supplied passwords: long, single-line', () => {
  assert.equal(assertPassword('a'.repeat(16)), 'a'.repeat(16));
  for (const bad of ['short', 'a'.repeat(201), `${'a'.repeat(20)}\nx`, 42]) assert.throws(() => assertPassword(bad));
});

test('a locale builds the database from template0 with that libc locale', () => {
  const sql = createDatabaseSql('bitroot_prod', 'pw', 'en_US.utf8');
  assert.match(sql, /CREATE DATABASE "bitroot_prod" OWNER "bitroot_prod_owner" TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER libc LOCALE 'en_US.utf8';/);
  assert.doesNotMatch(createDatabaseSql('x1', 'pw'), /TEMPLATE|LOCALE/);
  for (const bad of ["en_US.utf8'; drop", 'C', 'en_US', '../x.utf8']) assert.throws(() => createDatabaseSql('x1', 'pw', bad), bad);
  assert.equal(assertLocale('C.UTF-8'), 'C.UTF-8');
});

test('status lists installed locales', () => {
  assert.deepEqual(parseStatus('locales=en_US.utf8,en_IN.utf8').locales, ['en_US.utf8', 'en_IN.utf8']);
  assert.deepEqual(parseStatus('locales=').locales, []);
});

test('custom access grants nothing but the search_path', () => {
  assert.equal(grantSql('bitroot_prod', 'org_reader', 'custom', ['bitroot_org']), 'ALTER ROLE "org_reader" IN DATABASE "bitroot_prod" SET search_path = "bitroot_org";');
  assert.equal(grantSql('d', 'u', 'custom'), '');
  assert.throws(() => grantSql('d', 'u', 'custom', ['pg_catalog']));
});
