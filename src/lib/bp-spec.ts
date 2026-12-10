// bitpanel.json: what one app should look like on this server. `bitp up` sends it
// here, and the panel makes the server match it.
//
// The panel validates it again even though bitp already did: the file comes from
// a project folder an agent writes, so nothing in it is trusted.
//
// Values in `env` are meant to be committed to git. Secrets are listed by NAME
// only, in `secrets`; their values are set with `bitp env set`, which reads them
// from stdin, so they never land in the file, in git, or in a command line.

import { NAME_RE } from './control';
import { assertBranch } from './github';
import { assertOutDir } from './static-config';
import {
  assertCommand,
  assertHostname,
  assertEnvKey,
  assertEnvValue,
  assertRepo,
  assertRootDir,
  ValidationError,
} from './validate';

export interface BpSpec {
  name: string;
  /** service: a process on a port. static: built files served by nginx. */
  type: 'service' | 'static';
  /** static only: the build output folder inside the repo. */
  out: string;
  /** A git URL, or an absolute path to a local repo (bitp resolves "."). */
  source: string;
  branch: string;
  root: string;
  build: string;
  start: string;
  port: number | 'auto';
  /** Reachable from the internet through the tunnel, or only over Tailscale. */
  public: boolean;
  /** Zero-downtime releases, kept for rollback. */
  releases: boolean;
  env: Record<string, string>;
  secrets: string[];
  /** PostgreSQL databases the app needs: one entry per database. */
  databases: BpDatabase[];
  /** Custom domains, served through Traefik with a certificate. */
  domains: string[];
  /** Clone a private repo over ssh with this app's own deploy key (bitp deploy-key). */
  deployKey: boolean;
}

export interface BpDatabase {
  /** The short name in bitpanel.json. */
  name: string;
  /** The real database: <app>_<name>, dashes as underscores. */
  db: string;
  /** The env key that gets the connection string. */
  envKey: string;
}

const DB_SHORT = /^[a-z][a-z0-9_]{0,7}$/;
const MAX_DATABASES = 5;
const MAX_DOMAINS = 10;

/** "main" → DATABASE_URL; "cache" → CACHE_DATABASE_URL. Stable when more are added. */
export function databaseFor(app: string, name: string): BpDatabase {
  return {
    name,
    db: `${app.replace(/-/g, '_')}_${name}`,
    envKey: name === 'main' ? 'DATABASE_URL' : `${name.toUpperCase()}_DATABASE_URL`,
  };
}

const KNOWN = new Set([
  '$schema', 'name', 'type', 'source', 'branch', 'root', 'build', 'start', 'out',
  'port', 'public', 'releases', 'env', 'secrets', 'databases', 'domains', 'deployKey',
]);

// Part of the design, not built yet. Refused by name, so a file that uses one
// fails loudly rather than going live without it. Empty since part 2.
const LATER: Record<string, string> = {};

// Daemons the panel installs and runs; the same list as SYSTEM_APPS in the
// projects route, plus the panels themselves.
export const RESERVED = new Set([
  'cloudflared', 'deploy-webhook', 'bitroot-panel', 'bitroot-panel-enterprise', 'nginx', 'pocketbase', 'garage', 'postgres',
  // The sites folder holds every static site; an app by that name would shadow it.
  'static', 'postgres-backup', 'pm2-logrotate',
]);

// What a static site may not have: it is files, not a process.
const NOT_STATIC: Record<string, string> = {
  start: 'a static site has no start command',
  root: 'a static site has no root; use "out" for the build output folder',
  releases: 'a static site always keeps releases',
  env: 'a static site has no environment; build-time values go in the repo',
  secrets: 'a static site has no secrets',
  databases: 'a static site has no databases',
};
const STATIC_BUILD = /^(npm run [A-Za-z0-9][A-Za-z0-9:._-]{0,39})?$/;

function obj(v: unknown, what: string): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ValidationError(`${what} must be an object`);
  return v as Record<string, unknown>;
}

function bool(v: unknown, what: string, fallback: boolean): boolean {
  if (v === undefined) return fallback;
  if (typeof v !== 'boolean') throw new ValidationError(`${what} must be true or false`);
  return v;
}

/** A local source must be a real path inside the projects folder. */
export function isLocalSource(source: string): boolean {
  return source.startsWith('/');
}

export function assertLocalSource(source: string, root: string): string {
  const clean = source.replace(/\/+$/, '');
  if (!/^\/[A-Za-z0-9._/-]+$/.test(clean) || clean.split('/').includes('..')) {
    throw new ValidationError('source path has unsupported characters');
  }
  const base = root.replace(/\/+$/, '');
  if (!clean.startsWith(base + '/') || clean.length === base.length + 1) {
    throw new ValidationError(`a local source must be a project folder inside ${base}`);
  }
  return clean;
}

export function parseSpec(input: unknown, projectsRoot: string): BpSpec {
  const o = obj(input, 'bitpanel.json');
  for (const k of Object.keys(o)) {
    if (k in LATER) throw new ValidationError(LATER[k]);
    if (!KNOWN.has(k)) throw new ValidationError(`unknown field "${k}" in bitpanel.json`);
  }

  if (typeof o.name !== 'string' || !NAME_RE.test(o.name)) {
    throw new ValidationError('name: lowercase letters, digits and dashes, up to 32');
  }
  if (RESERVED.has(o.name)) throw new ValidationError(`${o.name} is part of the server itself; bitp cannot manage it`);
  const type = o.type ?? 'service';
  if (type !== 'service' && type !== 'static') throw new ValidationError('type must be "service" or "static"');
  if (type === 'static') {
    for (const k of Object.keys(NOT_STATIC)) if (o[k] !== undefined) throw new ValidationError(NOT_STATIC[k]);
  } else if (o.out !== undefined) {
    throw new ValidationError('"out" is for static sites only');
  }

  if (typeof o.source !== 'string' || !o.source) throw new ValidationError('source is required');
  const source = isLocalSource(o.source) ? assertLocalSource(o.source, projectsRoot) : assertRepo(o.source);

  const deployKey = bool(o.deployKey, 'deployKey', false);
  if (deployKey && !/^(git@|ssh:\/\/)/.test(source)) {
    throw new ValidationError('deployKey needs an ssh source, like git@github.com:owner/repo.git');
  }

  let port: number | 'auto' = 'auto';
  if (o.port !== undefined && o.port !== 'auto') {
    const p = Number(o.port);
    if (!Number.isInteger(p) || p < 1024 || p > 65535) throw new ValidationError('port must be "auto" or a number from 1024 to 65535');
    port = p;
  }

  const secrets: string[] = [];
  if (o.secrets !== undefined) {
    if (!Array.isArray(o.secrets)) throw new ValidationError('secrets must be a list of names');
    for (const k of o.secrets) secrets.push(assertEnvKey(k));
  }

  const env: Record<string, string> = {};
  if (o.env !== undefined) {
    for (const [k, v] of Object.entries(obj(o.env, 'env'))) {
      const key = assertEnvKey(k);
      if (secrets.includes(key)) throw new ValidationError(`${key} is in both env and secrets; secrets are set with bitp env set`);
      if (typeof v !== 'string') throw new ValidationError(`env ${key} must be a string`);
      env[key] = assertEnvValue(v);
    }
  }

  const databases: BpDatabase[] = [];
  if (o.databases !== undefined) {
    if (!Array.isArray(o.databases)) throw new ValidationError('databases must be a list of short names, for example ["main"]');
    if (o.databases.length > MAX_DATABASES) throw new ValidationError(`at most ${MAX_DATABASES} databases per app`);
    for (const d of o.databases) {
      if (typeof d !== 'string' || !DB_SHORT.test(d)) {
        throw new ValidationError('a database name is 1 to 8 lowercase letters, digits or underscores, starting with a letter');
      }
      if (databases.some((x) => x.name === d)) throw new ValidationError(`database ${d} is listed twice`);
      const db = databaseFor(o.name, d);
      if (db.envKey in env || secrets.includes(db.envKey)) {
        throw new ValidationError(`${db.envKey} is set by the database "${d}"; remove it from env and secrets`);
      }
      databases.push(db);
    }
  }

  const domains: string[] = [];
  if (o.domains !== undefined) {
    if (!Array.isArray(o.domains)) throw new ValidationError('domains must be a list of hostnames');
    if (o.domains.length > MAX_DOMAINS) throw new ValidationError(`at most ${MAX_DOMAINS} domains per app`);
    const suffix = (process.env.DOMAIN_SUFFIX ?? '').toLowerCase();
    for (const d of o.domains) {
      const h = typeof d === 'string' ? assertHostname(d) : '';
      if (!h) throw new ValidationError('a domain must be a hostname, for example shop.example.com');
      if (suffix && (h === suffix || h.endsWith(`.${suffix}`))) {
        throw new ValidationError(`${h} is under this server's own domain; use "public": true for ${o.name}.${suffix}`);
      }
      if (!domains.includes(h)) domains.push(h);
    }
  }

  if (type === 'static') {
    const build = o.build === undefined ? 'npm run build' : typeof o.build === 'string' ? o.build.trim() : null;
    if (build === null || !STATIC_BUILD.test(build)) {
      throw new ValidationError('a static site builds with "npm run <script>", or "" for no build');
    }
    return {
      name: o.name,
      type: 'static',
      // "." publishes the repo itself (no build); static-site drops dotfiles from it.
      out: (o.out ?? (build ? 'dist' : '.')) === '.' ? '.' : assertOutDir(o.out ?? 'dist'),
      source,
      branch: o.branch === undefined || o.branch === '' ? '' : assertBranch(o.branch),
      root: '',
      build,
      start: '',
      port,
      public: bool(o.public, 'public', false),
      releases: true,
      env: {},
      secrets: [],
      databases: [],
      domains,
      deployKey,
    };
  }

  return {
    name: o.name,
    type: 'service',
    out: '',
    source,
    branch: o.branch === undefined || o.branch === '' ? '' : assertBranch(o.branch),
    root: assertRootDir(o.root),
    build: assertCommand(o.build, 'build command'),
    start: assertCommand(o.start, 'start command'),
    port,
    public: bool(o.public, 'public', false),
    releases: bool(o.releases, 'releases', false),
    env,
    secrets,
    databases,
    domains,
    deployKey,
  };
}
