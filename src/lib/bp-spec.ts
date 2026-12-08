// bitpanel.json: what one app should look like on this server. `bp up` sends it
// here, and the panel makes the server match it.
//
// The panel validates it again even though bp already did: the file comes from
// a project folder an agent writes, so nothing in it is trusted.
//
// Values in `env` are meant to be committed to git. Secrets are listed by NAME
// only, in `secrets`; their values are set with `bp env set`, which reads them
// from stdin, so they never land in the file, in git, or in a command line.

import { NAME_RE } from './control';
import { assertBranch } from './github';
import {
  assertCommand,
  assertEnvKey,
  assertEnvValue,
  assertRepo,
  assertRootDir,
  ValidationError,
} from './validate';

export interface BpSpec {
  name: string;
  type: 'service';
  /** A git URL, or an absolute path to a local repo (bp resolves "."). */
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
}

const KNOWN = new Set([
  '$schema', 'name', 'type', 'source', 'branch', 'root', 'build', 'start',
  'port', 'public', 'releases', 'env', 'secrets', 'databases', 'domains',
]);

// Part of the design, not built yet. Refused by name, so a file that uses them
// fails loudly rather than going live without its database.
const LATER: Record<string, string> = {
  databases: 'databases in bitpanel.json are not supported yet; create one in the panel for now',
  domains: 'domains in bitpanel.json are not supported yet; add them in the panel for now',
};

// Daemons the panel installs and runs; the same list as SYSTEM_APPS in the
// projects route, plus the panels themselves.
export const RESERVED = new Set([
  'cloudflared', 'deploy-webhook', 'bitroot-panel', 'bitroot-panel-enterprise', 'nginx', 'pocketbase', 'garage', 'postgres',
]);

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
  if (RESERVED.has(o.name)) throw new ValidationError(`${o.name} is part of the server itself; bp cannot manage it`);
  const type = o.type ?? 'service';
  if (type === 'static') throw new ValidationError('type "static" is not supported by bp yet; use the panel for static sites');
  if (type !== 'service') throw new ValidationError('type must be "service"');

  if (typeof o.source !== 'string' || !o.source) throw new ValidationError('source is required');
  const source = isLocalSource(o.source) ? assertLocalSource(o.source, projectsRoot) : assertRepo(o.source);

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
      if (secrets.includes(key)) throw new ValidationError(`${key} is in both env and secrets; secrets are set with bp env set`);
      if (typeof v !== 'string') throw new ValidationError(`env ${key} must be a string`);
      env[key] = assertEnvValue(v);
    }
  }

  return {
    name: o.name,
    type: 'service',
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
  };
}
