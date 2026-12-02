import { NextRequest, NextResponse } from 'next/server';
import { runWithInput } from '@/lib/runner';
import { offsiteEnv } from '@/lib/postgres';
import { body, pgError } from '@/lib/postgres-http';

// Copy every backup to S3-compatible storage (R2, Garage, AWS) as it is made.
// The keys go to the engine on stdin and land in a 0600 file; they are never
// returned by any route.
export async function POST(req: NextRequest) {
  try {
    const b = await body(req);
    const str = (k: string, max = 300) => {
      const v = typeof b[k] === 'string' ? (b[k] as string).trim() : '';
      if (v.length > max || /[\n\r\0]/.test(v)) throw new Error(`invalid ${k}`);
      return v;
    };
    const cfg = {
      endpoint: str('endpoint'),
      bucket: str('bucket', 63),
      prefix: str('prefix', 200),
      region: str('region', 40),
      accessKeyId: str('accessKeyId'),
      secretAccessKey: str('secretAccessKey'),
    };
    if (!/^https:\/\/[\w.-]+(:\d+)?\/?$/.test(cfg.endpoint)) {
      return NextResponse.json({ error: 'endpoint must be https://host' }, { status: 400 });
    }
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(cfg.bucket)) {
      return NextResponse.json({ error: 'invalid bucket name' }, { status: 400 });
    }
    if (!cfg.accessKeyId || !cfg.secretAccessKey) {
      return NextResponse.json({ error: 'access key id and secret are required' }, { status: 400 });
    }
    const r = await runWithInput('postgres offsite-set', offsiteEnv(cfg));
    if (!r.ok) return NextResponse.json({ error: r.output || 'could not save' }, { status: 500 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return pgError(e);
  }
}

export async function DELETE() {
  const r = await runWithInput('postgres offsite-set', '');
  return NextResponse.json({ ok: r.ok });
}
