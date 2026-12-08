import { NextRequest, NextResponse } from 'next/server';
import { EnvFormatError, looksSecret, parseEnv } from '@/lib/env';
import { readProjectEnv, restartWithEnv, writeProjectEnv } from '@/lib/project-env';
import {
  assertEnvKey,
  assertEnvValue,
  assertName,
  ValidationError,
} from '@/lib/validate';

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ name: string }> },
) {
  try {
    const name = assertName((await params).name);
    const vars = parseEnv(await readProjectEnv(name)).map((v) => ({
      ...v,
      secret: looksSecret(v.key),
    }));
    return NextResponse.json({ vars });
  } catch (e) {
    // A value the .env format cannot carry is the caller's problem, not a fault.
    const bad = e instanceof ValidationError || e instanceof EnvFormatError;
    return NextResponse.json({ error: (e as Error).message }, { status: bad ? 400 : 500 });
  }
}

/**
 * Upsert env vars, and optionally restart the project so they take effect.
 * The careful parts (stdin, atomic write, checking the running process) are in
 * lib/project-env.ts, shared with bp.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ name: string }> },
) {
  try {
    const name = assertName((await params).name);
    const body = await req.json();
    const incoming: Array<{ key: string; value: string | null }> = body.vars ?? [];

    if (!Array.isArray(incoming) || incoming.length === 0) {
      return NextResponse.json({ error: 'no vars provided' }, { status: 400 });
    }

    // Validate everything before touching the file, so a bad key in position 9
    // cannot leave the first eight written.
    const changes = incoming.map((v) => ({
      key: assertEnvKey(v.key),
      value: v.value === null ? null : assertEnvValue(v.value),
    }));

    const write = await writeProjectEnv(name, changes);

    if (!write.ok) {
      return NextResponse.json({ ok: false, output: write.output }, { status: 500 });
    }

    if (!body.restart) {
      return NextResponse.json({ ok: true, output: write.output, restarted: false });
    }

    const restart = await restartWithEnv(name, changes);
    const { applied, missing } = restart;

    return NextResponse.json({
      ok: restart.ok && missing.length === 0,
      restarted: true,
      applied,
      missing,
      output: [write.output, restart.output].filter(Boolean).join('\n'),
      ...(missing.length
        ? {
            warning:
              `${missing.length} variable(s) were written to .env but are not in the ` +
              `running process. The app may read .env itself at startup, in which case ` +
              `this is harmless; otherwise it needs a full stop/start rather than a restart.`,
          }
        : {}),
    });
  } catch (e) {
    // A value the .env format cannot carry is the caller's problem, not a fault.
    const bad = e instanceof ValidationError || e instanceof EnvFormatError;
    return NextResponse.json({ error: (e as Error).message }, { status: bad ? 400 : 500 });
  }
}
