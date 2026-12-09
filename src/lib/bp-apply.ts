// Carries out a plan from bp-plan.ts, step by step, as one text stream for bp.
// The stream ends with "[[EXIT:0]]" when every step worked, and "[[EXIT:1]]"
// at the first one that did not; later steps then do not run.
//
// Like runStream, it keeps going if the client disconnects: a half-finished
// deploy is worse than an unread log.

import { audit, setAppOwner } from './control';
import { addDomain, syncSite } from './custom-domains';
import { createDatabase } from './postgres';
import { updateStaticConfig } from './static-config';
import { portForService } from './routes';
import { isLocalSource, type BpSpec } from './bp-spec';
import type { Plan, Step } from './bp-plan';
import { takePendingSecrets } from './bp-state';
import { restartWithEnv, writeProjectEnv, type EnvChange } from './project-env';
import { runStream } from './runner';
import { shq } from './validate';

const EXIT = /\[\[EXIT:(\d+)\]\]/;

/** Runs one shell command, forwarding its output; resolves to its exit code. */
async function shell(cmd: string, say: (s: string) => void, timeoutMs = 1_800_000): Promise<number> {
  const reader = runStream(cmd, timeoutMs).getReader();
  const dec = new TextDecoder();
  let code = 1;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    let text = dec.decode(value, { stream: true }).replaceAll('[[HB]]', '');
    const m = EXIT.exec(text);
    if (m) {
      code = Number(m[1]);
      text = text.replace(EXIT, '');
    }
    if (text) say(text);
  }
  return code;
}

// A local source belongs to the agent's Linux user, and git refuses to read a
// repository another user owns. Trust exactly this one folder, not every repo.
export function trustSourceCmd(source: string): string {
  const dirs = [source, `${source}/.git`];
  return dirs
    .map((d) => `{ git config --global --get-all safe.directory | grep -qxF ${shq(d)} || git config --global --add safe.directory ${shq(d)}; }`)
    .join(' && ');
}

function settingsEnv(s: { root: string; build: string; start: string }): string {
  return `ROOT_DIR=${shq(s.root)} BUILD_CMD=${shq(s.build)} START_CMD=${shq(s.start)}`;
}

export function applyPlan(spec: BpSpec, plan: Plan, who: { actor: string; tokenId: string | null }): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    async start(controller) {
      const say = (s: string) => {
        try {
          controller.enqueue(enc.encode(s));
        } catch {
          // client went away; keep working
        }
      };
      const done = (ok: boolean) => {
        say(`\n[[EXIT:${ok ? 0 : 1}]]`);
        try {
          controller.close();
        } catch {
          // already closed
        }
      };
      const log = (method: string, detail: string) =>
        audit({ actor: who.actor, tokenId: who.tokenId, method, path: `bitp ${spec.name}`, detail, ip: null });

      // Values to put in the running process at the end, so a changed env
      // takes effect even for apps that only read their environment.
      const envChanges: EnvChange[] = [];
      let addedDomains = false;
      const settings = plan.steps.find((s): s is Extract<Step, { kind: 'settings' }> => s.kind === 'settings');

      try {
        for (const step of plan.steps) {
          say(`\n▸ ${step.text}\n`);
          switch (step.kind) {
            case 'create': {
              const cmd =
                (isLocalSource(step.source) ? `${trustSourceCmd(step.source)} && ` : '') +
                `${settingsEnv(settings ?? spec)} GIT_TERMINAL_PROMPT=0 ${spec.deployKey ? 'DEPLOY_KEY=1 ' : ''}` +
                `project clone ${shq(spec.name)} ${shq(step.source)} ${step.port} ${shq(step.branch)}` +
                (step.public ? '' : ' --no-tunnel');
              if ((await shell(cmd, say)) !== 0) {
                log('BP-FAIL', `create failed`);
                return done(false);
              }
              setAppOwner(spec.name, who.actor, who.actor);
              const pending = await takePendingSecrets(spec.name, who.actor);
              if (pending.length) {
                const w = await writeProjectEnv(spec.name, pending);
                say(`  secrets ${pending.map((p) => p.key).join(', ')} moved into .env\n`);
                if (!w.ok) return done(false);
                envChanges.push(...pending);
              }
              break;
            }
            case 'create-static': {
              const cmd =
                (isLocalSource(step.source) ? `${trustSourceCmd(step.source)} && ` : '') +
                `DEPLOY_REF=${step.commit} BUILD_CMD=${shq(spec.build)} OUT_DIR=${shq(spec.out)} GIT_TERMINAL_PROMPT=0 ` +
                `static-site create ${shq(spec.name)} ${step.port} ${shq(step.source)} ${shq(step.branch)}` +
                (step.public ? '' : ' --no-tunnel');
              if ((await shell(cmd, say, 1_800_000)) !== 0) {
                log('BP-FAIL', 'create static site failed');
                return done(false);
              }
              setAppOwner(spec.name, who.actor, who.actor);
              break;
            }
            case 'static-settings': {
              // Only what changed: the panel's checks refuse "." as an output
              // folder, which a site without a build keeps.
              await updateStaticConfig(spec.name, {
                ...(step.build !== undefined ? { buildScript: step.build.replace(/^npm run /, '') } : {}),
                ...(step.out !== undefined ? { outDir: step.out } : {}),
              });
              say(`  saved; the build below uses them\n`);
              break;
            }
            case 'settings': {
              // On a new app the settings went in with the create step.
              if (plan.steps.some((s) => s.kind === 'create')) break;
              if ((await shell(`${settingsEnv(step)} project settings ${shq(spec.name)}`, say, 60_000)) !== 0) return done(false);
              break;
            }
            case 'releases': {
              if ((await shell(`project zero-downtime ${shq(spec.name)} ${step.on ? 'on' : 'off'}`, say)) !== 0) return done(false);
              break;
            }
            case 'env': {
              const changes = step.keys.map((k) => ({ key: k, value: spec.env[k] }));
              const w = await writeProjectEnv(spec.name, changes);
              say(`  ${w.output}\n`);
              if (!w.ok) return done(false);
              envChanges.push(...changes);
              break;
            }
            case 'database': {
              // The connection string goes straight into .env; it is never printed.
              const url = await createDatabase(step.db);
              const w = await writeProjectEnv(spec.name, [{ key: step.envKey, value: url }]);
              if (!w.ok) {
                say(`  database ${step.db} was created, but ${step.envKey} could not be written: ${w.output}\n`);
                log('BP-FAIL', `database ${step.db}: env not written`);
                return done(false);
              }
              say(`  created ${step.db}; ${step.envKey} is in .env\n`);
              log('BP-DB', `created database ${step.db} for ${spec.name}`);
              envChanges.push({ key: step.envKey, value: url });
              break;
            }
            case 'domain': {
              addDomain(spec.name, { domain: step.domain }, who.actor);
              log('BP-DOMAIN', `added ${step.domain} to ${spec.name}`);
              addedDomains = true;
              break;
            }
            case 'deploy': {
              const tool = spec.type === 'static' ? 'static-site' : 'project';
              if ((await shell(`DEPLOY_REF=${step.commit} GIT_TERMINAL_PROMPT=0 ${tool} deploy ${shq(spec.name)}`, say)) !== 0) {
                log('BP-FAIL', `deploy ${step.commit.slice(0, 7)} failed`);
                return done(false);
              }
              break;
            }
          }
        }

        if (envChanges.length) {
          say(`\n▸ restart with the new env\n`);
          const r = await restartWithEnv(spec.name, envChanges);
          if (r.missing.length) {
            say(`  not in the running process: ${r.missing.join(', ')} (fine if the app reads .env itself)\n`);
          }
        }
        if (addedDomains) {
          say(`\n▸ route the domains\n`);
          const port = await portForService(spec.name);
          if (!port) {
            say(`  ${spec.name} has no port registered; the panel routes its domains when it has one\n`);
          } else {
            const r = await syncSite(spec.name, port);
            for (const d of r.domains) {
              say(
                d.dns === 'valid'
                  ? `  ${d.domain}: DNS is right, served here${r.certified ? ' with a certificate' : '; the certificate follows in a minute'}\n`
                  : d.dns === 'invalid' && d.record?.type === 'CNAME'
                    ? `  ${d.domain}: the name already has another DNS record. The panel leaves it alone; point it with a CNAME to ${d.record.value}.\n`
                    : `  ${d.domain}: waiting for DNS${d.record ? ` (${d.record.type} ${d.record.name} → ${d.record.value})` : ''}. The panel checks every 5 minutes.\n`,
              );
            }
          }
        }
        log('BP-UP', plan.steps.map((s) => s.text).join('; '));
        say(`\n✓ ${spec.name} is up to date\n`);
        done(true);
      } catch (e) {
        say(`\nerror: ${(e as Error).message}\n`);
        done(false);
      }
    },
  });
}
