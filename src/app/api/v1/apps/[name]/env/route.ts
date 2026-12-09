import { NextRequest, NextResponse } from 'next/server';
import { approvalRequired, bpFail, fingerprint, requireCaller, spendApproval } from '@/lib/bp-http';
import { needsApproval } from '@/lib/bp-plan';
import { RESERVED } from '@/lib/bp-spec';
import { readAppState, writePendingSecrets } from '@/lib/bp-state';
import { ControlError, NAME_RE } from '@/lib/control';
import { looksSecret } from '@/lib/env';
import { restartWithEnv, writeProjectEnv } from '@/lib/project-env';
import { assertEnvKey, assertEnvValue, assertName } from '@/lib/validate';

export const dynamic = 'force-dynamic';

// bitp env list: key names only. Values are never sent back.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  try {
    await requireCaller();
    const name = assertName((await params).name);
    const s = await readAppState(name);
    return NextResponse.json({
      exists: s.exists,
      env: Object.keys(s.env).map((key) => ({ key, secret: looksSecret(key) })),
      pending: s.pendingSecrets,
    });
  } catch (e) {
    return bpFail(e);
  }
}

// bitp env set / unset. Values arrive in the JSON body, which bitp reads from
// stdin, so they are never in a command line. For an app bitp has not created
// yet, they wait until `bitp up` creates it.
export async function POST(req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  try {
    const c = await requireCaller();
    const name = assertName((await params).name);
    if (RESERVED.has(name)) throw new ControlError(`${name} is part of the server itself; bitp cannot manage it`);
    const body = await req.json();
    if (!Array.isArray(body.vars) || body.vars.length === 0 || body.vars.length > 100) {
      throw new ControlError('vars: a list of 1 to 100 {key, value} items (value null removes the key)');
    }
    const changes = (body.vars as Array<{ key: unknown; value: unknown }>).map((v) => ({
      key: assertEnvKey(v.key),
      value: v.value === null ? null : assertEnvValue(v.value),
    }));

    const s = await readAppState(name);
    if (!s.exists) {
      if (!NAME_RE.test(name)) throw new ControlError('name: lowercase letters, digits and dashes, up to 32');
      const w = await writePendingSecrets(name, changes, c.actor);
      if (!w.ok) throw new ControlError(w.output, 409);
      return NextResponse.json({ ok: true, pending: true, keys: changes.map((x) => x.key) });
    }

    if (needsApproval(c.actor, s)) {
      // The fingerprint covers keys AND values: approving one value does not
      // approve another.
      const approval = {
        action: 'bp-env',
        target: `${name}@${fingerprint(changes)}`,
        summary: `${c.actor} wants to ${changes.map((x) => (x.value === null ? `remove ${x.key}` : `set ${x.key}`)).join(', ')} on ${name}, owned by ${s.owner ?? 'nobody recorded'}`.slice(0, 300),
      };
      if (!spendApproval(body.approval, c, approval.action, approval.target)) return approvalRequired(approval);
    }

    const w = await writeProjectEnv(name, changes);
    if (!w.ok) return NextResponse.json({ error: w.output }, { status: 500 });
    if (body.restart === false) return NextResponse.json({ ok: true, restarted: false, keys: changes.map((x) => x.key) });
    const r = await restartWithEnv(name, changes);
    return NextResponse.json({ ok: r.ok, restarted: true, keys: changes.map((x) => x.key), missing: r.missing, lingering: r.lingering });
  } catch (e) {
    return bpFail(e);
  }
}
