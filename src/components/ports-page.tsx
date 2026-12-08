'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCw, Search } from 'lucide-react';
import { TableSkeleton } from '@/components/skeletons';
import { useLivePoll } from '@/lib/use-poll';
import type { Exposure, PortRow } from '@/lib/port-scan';

const EXPOSURE: Record<Exposure, { label: string; hint: string; tone: string }> = {
  all: {
    label: 'All interfaces',
    hint: 'Listens on every address; the firewall decides who gets through',
    tone: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/30 dark:text-amber-300 dark:border-amber-900',
  },
  address: {
    label: 'One address',
    hint: 'Listens on a single address of this machine',
    tone: 'bg-gray-50 text-gray-700 border-gray-200 dark:bg-gray-800/60 dark:text-gray-300 dark:border-gray-700',
  },
  tailnet: {
    label: 'Tailnet',
    hint: 'Only devices on the tailnet can reach it',
    tone: 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/30 dark:text-sky-300 dark:border-sky-900',
  },
  local: {
    label: 'This machine',
    hint: 'Loopback only: reachable from this server, or through the tunnel',
    tone: 'bg-green-50 text-green-800 border-green-200 dark:bg-green-950/30 dark:text-green-300 dark:border-green-900',
  },
};

const KIND: Record<NonNullable<PortRow['ownerKind']>, string> = {
  registry: 'service',
  pm2: 'pm2',
  docker: 'container',
  system: 'system',
};

export default function PortsPage() {
  const [rows, setRows] = useState<PortRow[] | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [udp, setUdp] = useState(false);
  const [only, setOnly] = useState<Exposure | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/ports', { cache: 'no-store' });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? `HTTP ${res.status}`);
      setErr(d.available ? '' : d.error ?? '');
      const next: PortRow[] = d.rows ?? [];
      let changed = false;
      setRows((prev) => {
        changed = JSON.stringify(prev) !== JSON.stringify(next);
        return changed ? next : prev;
      });
      return changed;
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  useLivePoll(load, { activeMs: 15_000, idleMs: 60_000 });

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (rows ?? []).filter((r) => {
      if (!udp && r.proto === 'udp') return false;
      if (only && r.exposure !== only) return false;
      if (!q) return true;
      return [String(r.port), r.owner, r.process, ...r.hostnames, ...r.addresses]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [rows, query, udp, only]);

  const tcp = (rows ?? []).filter((r) => r.proto === 'tcp');
  const counts = (Object.keys(EXPOSURE) as Exposure[]).map((e) => ({
    e,
    n: tcp.filter((r) => r.exposure === e).length,
  }));

  // "Is 3800 free?" is the question this page gets asked most.
  const asked = /^\d{1,5}$/.test(query.trim()) ? Number(query.trim()) : null;
  const askedTaken = asked !== null && (rows ?? []).some((r) => r.port === asked);

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-3xl font-display font-light tracking-tight">Ports</h1>
          <p className="text-gray-600 dark:text-gray-400 mt-2 text-pretty max-w-2xl">
            Every port open on this machine, what holds it, and who can reach it. Read-only:
            stop or restart an app from Services.
          </p>
        </div>
        <button
          onClick={load}
          disabled={loading}
          className="text-xs text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200 inline-flex items-center gap-1.5 py-2 transition-colors"
        >
          {loading ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
          {loading ? 'scanning…' : 'refresh'}
        </button>
      </div>

      {err && <p className="text-sm text-red-600 dark:text-red-400">{err}</p>}

      {!rows && !err && <TableSkeleton rows={8} cols={5} />}

      {rows && rows.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {counts.map(({ e, n }) => (
              <button
                key={e}
                onClick={() => setOnly(only === e ? null : e)}
                title={EXPOSURE[e].hint}
                className={`text-xs rounded-full border px-2.5 py-1 tabular-nums transition-opacity ${EXPOSURE[e].tone} ${
                  only && only !== e ? 'opacity-40' : ''
                }`}
              >
                {EXPOSURE[e].label} · {n}
              </button>
            ))}
            <label className="ml-auto inline-flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-400">
              <input type="checkbox" checked={udp} onChange={(e) => setUdp(e.target.checked)} />
              UDP too
            </label>
          </div>

          <div className="relative max-w-sm">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Port, app or hostname"
              className="w-full border rounded-lg pl-8 pr-3 py-2 text-sm bg-white dark:bg-gray-900"
            />
          </div>

          {asked !== null && asked > 0 && asked < 65536 && (
            <p className={`text-sm ${askedTaken ? 'text-amber-700 dark:text-amber-400' : 'text-green-700 dark:text-green-400'}`}>
              {askedTaken ? `Port ${asked} is in use.` : `Port ${asked} is free on this machine.`}
            </p>
          )}

          <div className="border rounded-lg overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-800/60 text-left text-xs text-gray-500 dark:text-gray-400">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Port</th>
                  <th className="px-4 py-2.5 font-medium">Held by</th>
                  <th className="px-4 py-2.5 font-medium">Reachable from</th>
                  <th className="px-4 py-2.5 font-medium">Public address</th>
                </tr>
              </thead>
              <tbody className="divide-y dark:divide-gray-800">
                {shown.map((r) => (
                  <tr key={`${r.proto}/${r.port}`} className="align-top">
                    <td className="px-4 py-2.5 font-mono tabular-nums whitespace-nowrap">
                      {r.port}
                      {r.proto === 'udp' && <span className="ml-1.5 text-[10px] text-gray-400">udp</span>}
                    </td>
                    <td className="px-4 py-2.5">
                      {r.owner ? (
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-gray-800 dark:text-gray-200">{r.owner}</span>
                          {r.ownerKind && (
                            <span className="text-[10px] uppercase text-gray-400">{KIND[r.ownerKind]}</span>
                          )}
                        </div>
                      ) : (
                        <span className="text-gray-400">
                          {r.process ? 'Not a panel app' : 'Another user (system)'}
                        </span>
                      )}
                      {r.process && (
                        <div className="font-mono text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                          {r.process}
                          {r.pid ? ` · pid ${r.pid}` : ''}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        title={`${EXPOSURE[r.exposure].hint}\n${r.addresses.join(', ')}`}
                        className={`inline-block text-xs rounded-full border px-2 py-0.5 ${EXPOSURE[r.exposure].tone}`}
                      >
                        {EXPOSURE[r.exposure].label}
                      </span>
                      <div className="font-mono text-[11px] text-gray-400 mt-1">{r.addresses.join('  ')}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      {r.hostnames.length ? (
                        r.hostnames.map((h) =>
                          h.startsWith('*') ? (
                            <span key={h} className="block text-gray-700 dark:text-gray-300" title="Every subdomain not routed elsewhere">
                              {h}
                            </span>
                          ) : (
                          <a
                            key={h}
                            href={`https://${h}`}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="block text-accent-600 dark:text-accent-400 hover:underline"
                          >
                            {h}
                          </a>
                          ),
                        )
                      ) : (
                        <span className="text-gray-300 dark:text-gray-600">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {shown.length === 0 && (
              <p className="px-4 py-6 text-sm text-gray-500 dark:text-gray-400">Nothing matches.</p>
            )}
          </div>

          <p className="text-xs text-gray-500 dark:text-gray-400 text-pretty max-w-3xl">
            The panel runs as an ordinary user, so sockets opened by root (SSH, Traefik, Docker&apos;s
            port forwarding) show their port but not their process. Command lines are never shown:
            they are where tokens and passwords end up.
          </p>
        </>
      )}
    </div>
  );
}
