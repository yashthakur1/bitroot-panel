import { execFile, spawn } from 'child_process';
import { readFileSync } from 'fs';
import os from 'os';
import path from 'path';

// Executes a command on the OnePlus server.
//
// EXEC_MODE=local  — the panel runs on the server itself; commands run directly.
// EXEC_MODE=ssh    — the panel runs elsewhere (e.g. dev on a laptop) and
//                    reaches the server via SSH over Tailscale.
//
// Callers must only pass commands composed from validated tokens (see validate.ts).

const MODE = process.env.EXEC_MODE === 'ssh' ? 'ssh' : 'local';

export interface RunResult {
  ok: boolean;
  output: string;
}

function buildArgv(wrapped: string): string[] {
  if (MODE === 'ssh') {
    const key = process.env.SSH_KEY ?? `${os.homedir()}/.ssh/id_ed25519`;
    const host = process.env.PHONE_HOST ?? '127.0.0.1';
    const port = process.env.PHONE_SSH_PORT ?? '8022';
    return [
      'ssh',
      '-i', key,
      '-p', port,
      '-o', 'IdentitiesOnly=yes',
      '-o', 'BatchMode=yes',
      '-o', 'ConnectTimeout=10',
      `user@${host}`,
      wrapped,
    ];
  }
  return ['sh', '-c', wrapped];
}

// The panel's own settings that a command may see. The scripts read only
// these; nothing they run needs a token.
const SHARED = new Set(['DOMAIN_SUFFIX', 'NEXT_PUBLIC_DOMAIN_SUFFIX', 'TAILNET_HOST', 'NEXT_PUBLIC_TAILNET_HOST', 'NODE_ENV']);
const SECRET_NAME = /(TOKEN|SECRET|PASSWORD|PASSWD|_KEY|_KEYS|_AUD)$|^(CF|GARAGE|TEAMLIFE)_/;
const ENV_FILES = ['.env', '.env.local', '.env.production', '.env.production.local'];

/** Key names in the panel's .env files, read fresh: the panel can rewrite them. */
export function panelEnvKeys(dir = process.cwd()): Set<string> {
  const keys = new Set<string>();
  for (const f of ENV_FILES) {
    let text = '';
    try {
      text = readFileSync(path.join(dir, f), 'utf8');
    } catch {
      continue;
    }
    for (const m of text.matchAll(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/gm)) keys.add(m[1]);
  }
  return keys;
}

/**
 * The environment for a command the panel runs. Not the panel's own: pm2 copies
 * the environment of whoever runs `pm2 start` or `pm2 restart --update-env`
 * into the app, so an app started from here would get the panel's PORT and
 * every token in its .env. An agent's app could then print them.
 */
export function childEnv(base: NodeJS.ProcessEnv = process.env, dir = process.cwd()): NodeJS.ProcessEnv {
  if (MODE === 'ssh') return base;
  const own = panelEnvKeys(dir);
  const env = {} as NodeJS.ProcessEnv;
  for (const [k, v] of Object.entries(base)) {
    if (SHARED.has(k)) env[k] = v;
    else if (k === 'PORT' || own.has(k) || SECRET_NAME.test(k)) continue;
    else env[k] = v;
  }
  env.PATH = `${os.homedir()}/bin:${base.PATH}`;
  return env;
}

/**
 * Where apps live, as shell variables every command can use: $BP_APPS,
 * $BP_RELEASES, $BP_SITES, $BP_REMOVED. A box migrated to the structured
 * layout has ~/.config/bitroot-panel/paths.env (BITPANEL_ROOT=/srv/bitpanel);
 * without it, the original layout under ~/apps. server-scripts read the same
 * file, so the panel and the scripts cannot disagree. System services (the
 * panel, postgres, pocketbase) are not apps and do not move.
 */
export const PATHS_SH =
  // `[ -f ] &&`: in POSIX sh a `.` of a missing file ends the whole shell.
  '[ -f "$HOME/.config/bitroot-panel/paths.env" ] && . "$HOME/.config/bitroot-panel/paths.env"; ' +
  'if [ -n "${BITPANEL_ROOT:-}" ]; then BP_APPS="$BITPANEL_ROOT/apps"; BP_RELEASES="$BITPANEL_ROOT/releases"; ' +
  'BP_SITES="$BITPANEL_ROOT/sites"; BP_REMOVED="$BITPANEL_ROOT/removed"; ' +
  'else BP_APPS="$HOME/apps"; BP_RELEASES="$HOME/apps/.releases"; BP_SITES="$HOME/apps/static"; BP_REMOVED="$HOME/apps/.removed"; fi; ';

export function run(command: string, timeoutMs = 30_000): Promise<RunResult> {
  // `export` rather than a prefix assignment: a prefix only works before a
  // simple command, and would be a syntax error before `for`/`if`/`while`.
  const wrapped = `export PATH="$HOME/bin:$PATH"; ${PATHS_SH}${command}`;
  const argv = buildArgv(wrapped);

  return new Promise((resolve) => {
    execFile(
      argv[0],
      argv.slice(1),
      { timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024, env: childEnv() },
      (err, stdout, stderr) => {
        const output = [stdout, stderr].filter(Boolean).join('\n').trim();
        resolve({ ok: !err, output: output || (err ? err.message : '') });
      },
    );
  });
}

// Runs a command with `input` on its stdin. Use this for anything carrying a
// credential.
//
// `project env NAME KEY=value` put every value into an argument vector, which is
// world-readable through `ps` on the device — and under EXEC_MODE=ssh the same
// string landed in ssh's argv on this host too. A value that never leaves stdin
// cannot be read that way. The command string itself stays argv-visible, so it
// must continue to carry only verbs and validated names.
export function runWithInput(
  command: string,
  input: string,
  timeoutMs = 30_000,
): Promise<RunResult> {
  const wrapped = `export PATH="$HOME/bin:$PATH"; ${PATHS_SH}${command}`;
  const argv = buildArgv(wrapped);

  return new Promise((resolve) => {
    const child = spawn(argv[0], argv.slice(1), { env: childEnv() });
    let out = '';
    let settled = false;

    const finish = (ok: boolean, extra = '') => {
      if (settled) return;
      settled = true;
      clearTimeout(killer);
      resolve({ ok, output: (out + extra).trim() });
    };

    const killer = setTimeout(() => {
      child.kill();
      finish(false, '\ntimed out');
    }, timeoutMs);

    child.stdout?.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr?.on('data', (d: Buffer) => (out += d.toString()));
    child.on('error', (e) => finish(false, `\n${e.message}`));
    child.on('close', (code) => finish(code === 0));

    // The child may exit before draining stdin; that arrives as EPIPE here and as
    // a non-zero close code above, which is where the failure should be reported.
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}

// Short-lived cache for read-only commands that several pages ask for at once
// (`pm2 jlist` above all). Spawning the pm2 CLI is the most expensive thing the
// panel does routinely, so collapsing concurrent callers matters on modest hardware.
const cache = new Map<string, { at: number; result: Promise<RunResult> }>();

export function runCached(command: string, ttlMs = 3000): Promise<RunResult> {
  const hit = cache.get(command);
  if (hit && Date.now() - hit.at < ttlMs) return hit.result;
  const result = run(command);
  cache.set(command, { at: Date.now(), result });
  return result;
}

// Raw byte stream of a file under $HOME on the server. Unlike runStream this
// adds no heartbeats or exit markers — anything injected would corrupt a
// binary payload. The caller must have validated the path.
export function readHomeFile(relativePath: string): ReadableStream<Uint8Array> {
  const argv = buildArgv(`cat "$HOME/${relativePath}"`);
  const child = spawn(argv[0], argv.slice(1), { env: childEnv() });

  return new ReadableStream({
    start(controller) {
      child.stdout?.on('data', (d: Buffer) => {
        try {
          controller.enqueue(new Uint8Array(d));
        } catch {
          // client went away
        }
      });
      child.on('error', () => {
        try {
          controller.close();
        } catch {
          // already closed
        }
      });
      child.on('close', () => {
        try {
          controller.close();
        } catch {
          // already closed
        }
      });
    },
    cancel() {
      child.kill();
    },
  });
}

// Streaming variant: returns the command's combined stdout/stderr as a web
// ReadableStream while it runs, terminated by a "[[EXIT:<code>]]" marker so
// the client can tell success from failure.
//
// Two reliability properties for long deploy pipelines:
//  - "[[HB]]" heartbeat bytes every 15s keep proxies (Cloudflare Tunnel)
//    from dropping the connection during silent phases like git clone.
//  - If the client disconnects, the command KEEPS RUNNING to completion —
//    a half-finished deploy is worse than a wasted stream.
export function runStream(command: string, timeoutMs = 600_000): ReadableStream<Uint8Array> {
  // `export` rather than a prefix assignment: a prefix only works before a
  // simple command, and would be a syntax error before `for`/`if`/`while`.
  const wrapped = `export PATH="$HOME/bin:$PATH"; ${PATHS_SH}${command}`;
  const argv = buildArgv(wrapped);
  const child = spawn(argv[0], argv.slice(1), { env: childEnv() });

  return new ReadableStream({
    start(controller) {
      const killer = setTimeout(() => child.kill(), timeoutMs);
      const push = (d: Buffer) => {
        try {
          controller.enqueue(new Uint8Array(d));
        } catch {
          // stream already closed (client went away); child continues
        }
      };
      const heartbeat = setInterval(() => push(Buffer.from('[[HB]]')), 15_000);
      child.stdout?.on('data', push);
      child.stderr?.on('data', push);
      child.on('error', (e) => push(Buffer.from(`\nerror: ${e.message}\n`)));
      child.on('close', (code) => {
        clearTimeout(killer);
        clearInterval(heartbeat);
        push(Buffer.from(`\n[[EXIT:${code ?? 1}]]`));
        try {
          controller.close();
        } catch {
          // already closed
        }
      });
    },
    // Deliberately no cancel() kill: a disconnected browser must not abort
    // a deploy in flight. The timeout above remains the only hard stop.
  });
}
