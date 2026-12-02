import { runStream } from '@/lib/runner';

// Install the binaries, create the cluster, start it under pm2 and schedule
// nightly backups. Every step is idempotent, so this doubles as "repair".
export async function POST() {
  return new Response(
    runStream('postgres setup', 1_200_000),
    {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-cache',
        'X-Accel-Buffering': 'no',
      },
    },
  );
}
