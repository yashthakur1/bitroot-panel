// Reading and writing an app's .env, for the panel's env page and for bp.
// Moved here from the env route unchanged, so both use one careful writer.
//
// Three things this deliberately does NOT do:
//
//   * It does not pass values as command arguments. `project env NAME KEY=value`
//     put every value in an argv, readable by anything on the device via `ps`.
//     The whole file travels on stdin; the command line carries only the name.
//
//   * It does not edit the file with `sed`. `project env` ran
//     `sed -i "s/^${key}=.*/${key}=${val}/"`, so any `/`, `&` or `\` in a value
//     corrupted the file. Edits are computed in Node and the finished file is
//     written atomically.
//
//   * It does not report success merely because the file was written. pm2
//     replays the environment captured when a process was created and never
//     re-reads .env, so after a restart the running process is inspected, and
//     any key that did not land comes back in `missing`.

import { run, runWithInput } from './runner';
import { applyEnvEdits, parseEnv } from './env';
import { shq } from './validate';

// Same lookup as `project_dir` in server-scripts/project: services live under
// ~/apps, and anything not yet migrated falls back to ~/Downloads.
export const projectDir = (name: string) =>
  `d="$BP_APPS/${name}"; [ -d "$d" ] || d="$HOME/apps/${name}"; [ -d "$d" ] || d="$HOME/Downloads/${name}"`;

export type EnvChange = { key: string; value: string | null };

export async function readProjectEnv(name: string): Promise<string> {
  const r = await run(`${projectDir(name)}; cat "$d/.env" 2>/dev/null || true`);
  return r.output;
}

export async function readProjectEnvVars(name: string): Promise<Record<string, string>> {
  return Object.fromEntries(parseEnv(await readProjectEnv(name)).map((v) => [v.key, v.value]));
}

/** Applies the changes to the app's .env. Keys and values must be validated already. */
export async function writeProjectEnv(name: string, changes: EnvChange[]): Promise<{ ok: boolean; output: string }> {
  const next = applyEnvEdits(await readProjectEnv(name), changes);
  // umask before the redirect so the file is never briefly world-readable, and
  // a rename so a failed write cannot truncate a working .env.
  return runWithInput(
    `${projectDir(name)}; [ -d "$d" ] || { echo "no such project: ${name}" >&2; exit 1; }; ` +
      `umask 077; cat > "$d/.env.tmp" && mv "$d/.env.tmp" "$d/.env" && echo "wrote $d/.env"`,
    next,
    60_000,
  );
}

/**
 * Restarts the app with these values in its environment, then reports which
 * keys the running process really has.
 */
export async function restartWithEnv(
  name: string,
  changes: EnvChange[],
): Promise<{ ok: boolean; output: string; applied: string[]; missing: string[]; lingering: string[] }> {
  // pm2 --update-env copies the environment of the pm2 CLI process into the app,
  // so the values have to be in *this* command's shell. They arrive on stdin as
  // `export K='v'` lines quoted with shq, which sh parses literally: no glob, no
  // `$` expansion, and newlines survive.
  //
  // --update-env only adds and changes: a removed key would stay in the process.
  // So when a key goes, the app starts again from nothing with the whole .env
  // as it is now (`project respawn`), and the probe checks the key is gone.
  const removing = changes.some((c) => c.value === null);
  const values = removing
    ? Object.entries(await readProjectEnvVars(name)).map(([key, value]) => ({ key, value }))
    : changes.filter((c): c is { key: string; value: string } => c.value !== null);
  const exports = values.map((c) => `export ${c.key}=${shq(c.value)}`).join('\n');

  const restart = await runWithInput(
    removing ? `eval "$(cat)"; project respawn ${shq(name)}` : `eval "$(cat)"; pm2 restart ${shq(name)} --update-env`,
    exports,
    removing ? 600_000 : 90_000,
  );

  // Only key NAMES are read back: printing values would put them in this
  // process's output and, from there, into logs.
  const keys = changes.filter((c) => c.value !== null).map((c) => c.key);
  const gone = changes.filter((c) => c.value === null).map((c) => c.key);
  const probe = await run(
    `pm2 jlist 2>/dev/null | node -e '` +
      `let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{` +
      `try{const a=JSON.parse(s).find(x=>x.name===process.argv[1]);` +
      `const e=(a&&a.pm2_env)||{};` +
      `console.log(process.argv.slice(2).filter(k=>e[k]!==undefined).join(","))}` +
      `catch(err){console.log("")}})' ${shq(name)} ${[...keys, ...gone].map(shq).join(' ')}`,
    30_000,
  );
  const present = probe.output.trim().split(',').filter(Boolean);
  const applied = present.filter((k) => keys.includes(k));
  const missing = keys.filter((k) => !applied.includes(k));
  /** Removed from .env but still in the running process. */
  const lingering = gone.filter((k) => present.includes(k));
  return { ok: restart.ok && missing.length === 0 && lingering.length === 0, output: restart.output, applied, missing, lingering };
}
