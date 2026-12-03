// What version of the panel is running here, and is there a newer one.
//
// GitHub releases are the record. CI creates one only after the tests pass, so a
// tag whose checks failed is never offered. github.com/.../releases/latest
// answers with a redirect naming the tag: no credential, and none of the API's
// rate limit. npm used to be asked, which forced an npm publish per release.

import { run } from './runner';
import { shq } from './validate';

const LATEST_RELEASE = 'https://github.com/yashthakur1/bitroot-panel/releases/latest';

const APP = '"$HOME/apps/bitroot-panel"';

export interface VersionInfo {
  /** e.g. "0.1.1", or null when this was not installed from a tag. */
  installed: string | null;
  /** Short commit, always available. */
  commit: string | null;
  /** Latest published, or null if GitHub could not be reached. */
  latest: string | null;
  updateAvailable: boolean;
  /** True when running a branch rather than a release. */
  unpinned: boolean;
}

function clean(v: string | null | undefined): string | null {
  if (!v) return null;
  const m = /^v?(\d+\.\d+\.\d+)/.exec(v.trim());
  return m ? m[1] : null;
}

// Numeric compare per field. String comparison gets 0.10.0 vs 0.9.0 wrong, and
// that is exactly the release where it would start mattering.
function newer(a: string, b: string): boolean {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) > (pb[i] ?? 0)) return true;
    if ((pa[i] ?? 0) < (pb[i] ?? 0)) return false;
  }
  return false;
}

/**
 * The version a releases/latest redirect points at. With no releases it points
 * at the bare list instead, which is not a version and must not become one.
 */
export function releaseFromLocation(location: string | null): string | null {
  return /\/releases\/tag\/v(\d+\.\d+\.\d+)$/.exec(location ?? '')?.[1] ?? null;
}

let cached: { at: number; latest: string | null } | null = null;

async function latestPublished(force = false): Promise<string | null> {
  // Cached for a minute, not an hour. The hour was chosen to avoid hitting GitHub
  // on every visit to the setup page, but it meant a plain page load could
  // answer "up to date" from a check made fifty minutes earlier - stating a
  // stale cache as a fact, and leaving the real answer behind a button nobody
  // knows they have to press. One request per minute is not a load
  // problem; silently reporting the wrong version is a correctness one.
  //
  // An explicit re-scan still bypasses it entirely.
  if (!force && cached && Date.now() - cached.at < 60 * 1000) return cached.latest;
  try {
    const res = await fetch(LATEST_RELEASE, {
      method: 'HEAD',
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    const v = releaseFromLocation(res.headers.get('location'));
    cached = { at: Date.now(), latest: v };
    return v;
  } catch {
    cached = { at: Date.now(), latest: null };
    return null;
  }
}

export async function versionInfo(force = false): Promise<VersionInfo> {
  const [marker, described, head] = await Promise.all([
    run(`cat ${APP}/.bitpanel-version 2>/dev/null || true`, 10_000),
    run(`git -C ${APP} describe --tags --exact-match 2>/dev/null || true`, 15_000),
    run(`git -C ${APP} rev-parse --short HEAD 2>/dev/null || true`, 15_000),
  ]);

  // git is asked first - it reflects what is checked out right now, where the
  // marker file only reflects what the installer last wrote.
  const installed =
    clean(described.output) || clean(marker.output.match(/^ref=(.*)$/m)?.[1]) || null;
  const commit = head.output.trim().split('\n').pop()?.trim() || null;
  const latest = await latestPublished(force);

  return {
    installed,
    commit: commit && /^[0-9a-f]{6,40}$/.test(commit) ? commit : null,
    latest,
    updateAvailable: Boolean(installed && latest && newer(latest, installed)),
    unpinned: !installed,
  };
}

// Runs detached and writes to a log: a build takes minutes on a phone, and the
// process being restarted at the end is the one serving the request that asked
// for it. Progress is read back from the log rather than held on a connection.
export const UPDATE_LOG = '"$HOME/.config/bitroot-panel/update.log"';

// npm install rewrites package-lock.json when its version field lags package.json,
// which it did from 0.10.3 to 0.14.5. That edit then blocked the next checkout
// ("local changes would be overwritten"). Nobody edits the lock file on a
// server, so it is put back before switching releases.
export async function startUpdate(target: string): Promise<void> {
  const tag = `v${target.replace(/^v/, '')}`;
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error('invalid version');

  // Written to a file and then run, rather than passed inline. The script has
  // to survive one layer of sh -c already; nesting quotes through a second is
  // how a working command becomes a silently truncated one.
  const script = [
    'set -e',
    'APP="$HOME/apps/bitroot-panel"',
    'LOG="$HOME/.config/bitroot-panel/update.log"',
    'mkdir -p "$HOME/.config/bitroot-panel"',
    'exec > "$LOG" 2>&1',
    `echo "== updating to ${tag} =="`,
    'cd "$APP"',
    `git fetch --depth 1 origin "refs/tags/${tag}:refs/tags/${tag}"`,
    'git checkout -q -- package-lock.json 2>/dev/null || true',
    `git checkout -q --detach "${tag}"`,
    'echo "== installing dependencies =="',
    // Build tools live in devDependencies, and an inherited NODE_ENV=production
    // would omit exactly the ones the build needs.
    'env -u NODE_ENV npm install --include=dev --no-audit --no-fund',
    'echo "== building =="',
    'NODE_OPTIONS=--max-old-space-size=2048 npm run build',
    // The panel drives scripts that live in ~/bin, outside the tree it just
    // updated. The installer and the push hook both sync them; updating from
    // the panel did not, so a release could ship a new script and leave the old
    // one running - silently, because nothing fails, it just behaves like the
    // version before.
    'echo "== syncing ~/bin scripts =="',
    'mkdir -p "$HOME/bin"',
    'for f in server-scripts/*; do',
    '  [ -f "$f" ] || continue',
    '  b=$(basename "$f")',
    '  case "$b" in *-template|*.conf) continue ;; esac',
    '  head -c 2 "$f" | grep -q "^#!" || continue',
    '  cmp -s "$f" "$HOME/bin/$b" || { cp "$f" "$HOME/bin/$b"; chmod +x "$HOME/bin/$b"; echo "   updated $b"; }',
    'done',
    '{ echo "ref=$(git describe --tags --always 2>/dev/null)";',
    '  echo "commit=$(git rev-parse --short HEAD 2>/dev/null)";',
    '  echo "installed=$(date -u +%Y-%m-%dT%H:%M:%SZ)"; } > "$APP/.bitpanel-version"',
    // "done" is written before the restart, not after. Restarting takes this
    // script's process group with it, so a marker written afterwards never
    // appears - and a successful update looked like a timeout to anything
    // waiting for it.
    'echo "== done =="',
    'echo "== restarting =="',
    // panel-restart parses .env rather than sourcing it: a value with a space
    // runs as a command and empties the variable.
    '"$HOME/bin/panel-restart" || pm2 restart bitroot-panel --update-env',
  ].join('\n');

  await run(
    `mkdir -p "$HOME/.config/bitroot-panel" && printf %s ${shq(script)} > "$HOME/.config/bitroot-panel/update.sh" && ` +
      'nohup sh "$HOME/.config/bitroot-panel/update.sh" >/dev/null 2>&1 &',
    15_000,
  );
}

export async function updateLog(): Promise<string> {
  const r = await run(`cat ${UPDATE_LOG} 2>/dev/null || true`, 10_000);
  return r.output.slice(-4000);
}
