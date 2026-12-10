// What the server has now for one app, in the shape bp-plan.ts compares
// against. Reads only.

import { appOwner } from './control';
import type { BpSpec } from './bp-spec';
import { dnsHint, domainSite, listDomains } from './custom-domains';
import { databaseExists, engineStatus } from './postgres';
import { parseEnv } from './env';
import type { AppState } from './bp-plan';
import { readProjectEnvVars } from './project-env';
import { run, runWithInput } from './runner';
import { shq } from './validate';
import { applyEnvEdits } from './env';

/** Where agents keep their projects; local sources must be inside it. */
export function projectsRoot(): string {
  return process.env.BITPANEL_PROJECTS_ROOT || `${process.env.HOME ?? '/home/ubuntu'}/hetz-coding-projects`;
}

// Secrets set before their app exists wait here, readable only by this user,
// until `bitp up` creates the app and moves them into its .env.
const PENDING = '"$HOME/.config/bitroot-panel/pending-env"';

const b64 = (s: string) => Buffer.from(s, 'base64').toString('utf8');

/**
 * `wanted` is the bitpanel.json being planned. PostgreSQL and the public IP are
 * asked only when it lists databases or domains: most plans need neither.
 */
export async function readAppState(name: string, wanted?: Pick<BpSpec, 'databases' | 'domains'>): Promise<AppState> {
  // One shell call. Each field is base64, so no value can break the format.
  const r = await run(
    `n=${shq(name)}; d="$BP_APPS/$n"; [ -d "$d" ] || d="$HOME/apps/$n"; [ -d "$d" ] || d="$HOME/Downloads/$n"; ` +
      `e() { printf '%s=' "$1"; printf '%s' "$2" | base64 | tr -d '\\n'; echo; }; ` +
      `if [ -d "$d" ]; then e EXISTS 1; else e EXISTS ''; fi; ` +
      `e SOURCE "$(git -C "$d" remote get-url origin 2>/dev/null)"; ` +
      `ROOT_DIR=''; BUILD_CMD=''; START_CMD=''; RELEASES=''; ` +
      `f="$HOME/.config/bitroot-panel/projects/$n.conf"; [ -f "$f" ] && . "$f"; ` +
      `e ROOT "$ROOT_DIR"; e BUILD "$BUILD_CMD"; e START "$START_CMD"; e RELEASES "$RELEASES"; ` +
      `e PORT "$(grep "^$n=" "$HOME/bin/ports.conf" 2>/dev/null | cut -d= -f2)"; ` +
      `e COMMIT "$([ -d "$d" ] && project commit "$n" 2>/dev/null)"; ` +
      `e PENDING "$(cat ${PENDING}/"$n".env 2>/dev/null)"; ` +
      // A static site lives in ~/apps/static/<name>, its checkout in src/.
      `s="$BP_SITES/$n"; if [ -d "$s" ]; then e TYPE static; ` +
      `BUILD_CMD=''; OUT_DIR=''; [ -f "$s/.staticrc" ] && . "$s/.staticrc"; ` +
      `e SBUILD "$BUILD_CMD"; e SOUT "$OUT_DIR"; e SSOURCE "$(git -C "$s/src" remote get-url origin 2>/dev/null)"; ` +
      // The live commit is the live release's (after a rollback it is not HEAD):
      // releases are named <stamp>-<short sha>, and public links to the live one.
      `l=$(basename "$(readlink "$s/public" 2>/dev/null)" 2>/dev/null); c=''; ` +
      `case "$l" in *-*) c=$(git -C "$s/src" rev-parse --verify --quiet "\${l##*-}^{commit}" 2>/dev/null) ;; esac; ` +
      `e SCOMMIT "\${c:-$(git -C "$s/src" rev-parse HEAD 2>/dev/null)}"; fi`,
    30_000,
  );
  const f: Record<string, string> = {};
  for (const line of r.output.split('\n')) {
    const i = line.indexOf('=');
    if (i > 0) f[line.slice(0, i)] = b64(line.slice(i + 1));
  }
  const isStatic = f.TYPE === 'static';
  const exists = f.EXISTS === '1' || isStatic;
  const port = Number(f.PORT);
  const rawCommit = isStatic ? f.SCOMMIT : f.COMMIT;
  const commit = /^[0-9a-f]{40}$/.test(rawCommit ?? '') ? rawCommit : null;
  if (isStatic) {
    return {
      exists: true,
      type: 'static',
      out: f.SOUT || 'dist',
      owner: appOwner(name),
      source: f.SSOURCE || null,
      root: '',
      build: f.SBUILD ?? '',
      start: '',
      releases: true,
      port: Number.isInteger(port) && port > 0 ? port : null,
      env: {},
      pendingSecrets: [],
      liveCommit: commit,
      ...(await extras(name, wanted)),
    };
  }
  return {
    exists,
    type: exists ? 'service' : null,
    out: '',
    owner: appOwner(name),
    source: f.SOURCE || null,
    root: f.ROOT ?? '',
    build: f.BUILD ?? '',
    start: f.START ?? '',
    releases: f.RELEASES === '1',
    port: Number.isInteger(port) && port > 0 ? port : null,
    env: exists ? await readProjectEnvVars(name) : {},
    pendingSecrets: parseEnv(f.PENDING ?? '').map((v) => v.key),
    liveCommit: commit,
    ...(await extras(name, wanted)),
  };
}

// The first line names who set them. Only that actor's `bitp up` may move them
// into the new app, so an agent cannot plant values in someone else's app.
const byLine = (actor: string) => `# set by ${actor}`;

/** Stores secret values for an app that bitp has not created yet. */
export async function writePendingSecrets(
  name: string,
  changes: Array<{ key: string; value: string | null }>,
  actor: string,
): Promise<{ ok: boolean; output: string }> {
  const cur = await run(`cat ${PENDING}/${shq(name)}.env 2>/dev/null || true`);
  const first = cur.output.split('\n')[0];
  if (cur.output && first !== byLine(actor)) {
    return { ok: false, output: `secrets for ${name} are already waiting, set by someone else` };
  }
  const body = cur.output.split('\n').slice(1).join('\n');
  const next = `${byLine(actor)}\n${applyEnvEdits(body, changes)}`;
  return runWithInput(
    `umask 077; mkdir -p ${PENDING} && f=${PENDING}/${shq(name)}.env && cat > "$f.tmp" && mv "$f.tmp" "$f" && echo "saved for when ${name} is created"`,
    next,
    30_000,
  );
}

/** The pending secrets of a new app, removed from the waiting area. */
export async function takePendingSecrets(name: string, actor: string): Promise<Array<{ key: string; value: string }>> {
  const r = await run(`cat ${PENDING}/${shq(name)}.env 2>/dev/null || true`);
  if (!r.output || r.output.split('\n')[0] !== byLine(actor)) return [];
  await run(`rm -f ${PENDING}/${shq(name)}.env`);
  return parseEnv(r.output).map((v) => ({ key: v.key, value: v.value }));
}

async function extras(
  name: string,
  wanted?: Pick<BpSpec, 'databases' | 'domains'>,
): Promise<Pick<AppState, 'pgReady' | 'databases' | 'domains' | 'domainDns' | 'domainTaken'>> {
  const dbs = wanted?.databases ?? [];
  let pgReady = false;
  const databases: Record<string, boolean> = {};
  if (dbs.length) {
    pgReady = await engineStatus().then((e) => e.running, () => false);
    if (pgReady) for (const d of dbs) databases[d.db] = await databaseExists(d.db);
  }
  const domains = listDomains(name).map((r) => r.domain);
  const domainDns: AppState['domainDns'] = {};
  for (const d of (wanted?.domains ?? []).filter((x) => !domains.includes(x))) {
    const h = await dnsHint(d);
    if (h.record) domainDns[d] = { type: h.record.type, value: h.record.value, auto: h.auto };
  }
  const domainTaken: Record<string, string> = {};
  for (const d of wanted?.domains ?? []) {
    const site = domainSite(d);
    if (site && site !== name) domainTaken[d] = site;
  }
  return { pgReady, databases, domains, domainDns, domainTaken };
}

/** The script that manages this app: static-site for static sites, project for the rest. */
export async function toolFor(name: string): Promise<'static-site' | 'project'> {
  const r = await run(`[ -d "$BP_SITES/"${shq(name)} ] && echo static || true`);
  return r.output.trim() === 'static' ? 'static-site' : 'project';
}
