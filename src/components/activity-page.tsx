"use client";

import { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff, Bot, Check, Copy, KeyRound, Loader2, User, X } from 'lucide-react';
import { Button } from './ui/button';
import { useLivePoll } from '@/lib/use-poll';

interface Approval {
  id: string;
  actor: string;
  action: string;
  target: string;
  summary: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'used';
  createdAt: number;
  decidedBy: string | null;
  deadline: number;
}

interface Token {
  id: string;
  name: string;
  kind: 'personal' | 'agent';
  owner: string;
  createdAt: number;
  expiresAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
}

interface Entry {
  id: number;
  at: number;
  actor: string;
  tokenId: string | null;
  method: string;
  path: string;
  detail: string | null;
  ip: string | null;
}

const when = (s: number | null) => (s ? new Date(s * 1000).toLocaleString() : 'never');
const minutesLeft = (deadline: number) => Math.max(0, Math.ceil((deadline - Date.now() / 1000) / 60));

const STATUS_CLS: Record<Approval['status'], string> = {
  pending: 'text-amber-700 dark:text-amber-300',
  approved: 'text-green-700 dark:text-green-400',
  used: 'text-gray-500',
  rejected: 'text-red-600 dark:text-red-400',
  expired: 'text-gray-500',
};

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: 'no-store', ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

function Who({ actor }: { actor: string }) {
  const agent = actor.startsWith('agent:');
  return (
    <span className="inline-flex items-center gap-1 font-medium">
      {agent ? <Bot size={14} /> : <User size={14} />}
      {actor}
    </span>
  );
}

export default function ActivityPage() {
  const [approvals, setApprovals] = useState<Approval[] | null>(null);
  const [teamlife, setTeamlife] = useState<{ on: boolean; approvers: number }>({ on: false, approvers: 0 });
  const [tokens, setTokens] = useState<Token[] | null>(null);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [secret, setSecret] = useState<{ name: string; value: string } | null>(null);
  const [form, setForm] = useState({ name: '', kind: 'personal', days: 90 });

  const load = useCallback(async () => {
    try {
      const [a, t, l] = await Promise.all([
        api<{ approvals: Approval[]; teamlife: { on: boolean; approvers: number } }>('/api/approvals'),
        api<{ tokens: Token[] }>('/api/tokens'),
        api<{ entries: Entry[] }>('/api/audit?limit=100'),
      ]);
      const changed = JSON.stringify(a.approvals) !== JSON.stringify(approvals);
      setApprovals(a.approvals);
      setTeamlife(a.teamlife);
      setTokens(t.tokens);
      setEntries(l.entries);
      setError('');
      return changed;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  }, [approvals]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Fast while something waits, so an approval shows up while you are looking.
  useLivePoll(load, { activeMs: 5000, idleMs: 20000 });

  const decide = async (id: string, decision: 'approve' | 'reject') => {
    setBusy(id);
    try {
      await api('/api/approvals', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id, decision }),
      });
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const create = async () => {
    setBusy('create');
    try {
      const r = await api<{ secret: string; token: Token }>('/api/tokens', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form),
      });
      setSecret({ name: r.token.name, value: r.secret });
      setForm({ name: '', kind: 'personal', days: 90 });
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const revoke = async (t: Token) => {
    if (!window.confirm(`Revoke ${t.name}? Anything using it stops working at once.`)) return;
    setBusy(t.id);
    try {
      await api(`/api/tokens?id=${t.id}`, { method: 'DELETE' });
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const checkLink = async () => {
    setBusy('teamlife');
    try {
      const r = await api<{ message: string }>('/api/approvals', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'check-teamlife' }),
      });
      setNote(`TeamLife ${r.message}.`);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const pending = approvals?.filter((a) => a.status === 'pending') ?? [];
  const decided = approvals?.filter((a) => a.status !== 'pending').slice(0, 10) ?? [];
  const live = (t: Token) => !t.revokedAt && t.expiresAt > Date.now() / 1000;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-display font-light tracking-tight">Activity</h1>
        <p className="text-gray-600 dark:text-gray-400 mt-2 max-w-2xl" style={{ textWrap: 'pretty' }}>
          What agents ask to do, the tokens that let tools act on this panel, and a log of every
          change, whoever made it.
        </p>
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      {/* Waiting for you */}
      <section className="space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h2 className="text-lg font-medium">Waiting for you {pending.length > 0 && `(${pending.length})`}</h2>
          <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
            {teamlife.on ? <Bell size={14} /> : <BellOff size={14} />}
            {!teamlife.on
              ? 'TeamLife off: set TEAMLIFE_APPROVALS_KEY in .env'
              : teamlife.approvers
                ? 'Also in the TeamLife app'
                : 'Shown in TeamLife; decide here'}
            {teamlife.on && (
              <Button variant="outline" size="sm" disabled={busy === 'teamlife'} onClick={checkLink}>
                Check link
              </Button>
            )}
          </div>
        </div>
        {note && <p className="text-sm text-gray-600 dark:text-gray-400">{note}</p>}
        {approvals === null ? (
          <Loader2 className="animate-spin" size={18} />
        ) : pending.length === 0 ? (
          <p className="text-sm text-gray-500">Nothing is waiting. Risky actions by agents appear here.</p>
        ) : (
          pending.map((a) => (
            <div
              key={a.id}
              className="border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 rounded-xl p-4 space-y-3"
            >
              <div className="text-sm flex flex-wrap gap-x-2">
                <Who actor={a.actor} /> wants to <strong>{a.action}</strong>
                <code>{a.target}</code>
              </div>
              <p className="text-sm" style={{ textWrap: 'pretty' }}>{a.summary}</p>
              <div className="flex items-center gap-2 flex-wrap">
                <Button disabled={busy === a.id} onClick={() => decide(a.id, 'approve')}>
                  <Check size={15} className="mr-1.5" /> Approve
                </Button>
                <Button variant="outline" disabled={busy === a.id} onClick={() => decide(a.id, 'reject')}>
                  <X size={15} className="mr-1.5" /> Reject
                </Button>
                <span className="text-xs text-gray-500">expires in {minutesLeft(a.deadline)} min</span>
              </div>
            </div>
          ))
        )}
        {decided.length > 0 && (
          <ul className="text-sm space-y-1">
            {decided.map((a) => (
              <li key={a.id} className="flex flex-wrap gap-x-2 text-gray-600 dark:text-gray-400">
                <span className={STATUS_CLS[a.status]}>{a.status}</span>
                <span>{a.action} <code>{a.target}</code></span>
                <span>for {a.actor}</span>
                {a.decidedBy && <span>by {a.decidedBy}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Tokens */}
      <section className="space-y-3">
        <h2 className="text-lg font-medium">Tokens</h2>
        <p className="text-sm text-gray-600 dark:text-gray-400 max-w-2xl" style={{ textWrap: 'pretty' }}>
          A <strong>personal</strong> token acts as you, for <code>bp</code> on a laptop or in CI. An{' '}
          <strong>agent</strong> token is for an AI agent on this machine: it may use only the agent
          API, and risky actions wait for your approval above.
        </p>

        {secret && (
          <div className="border border-green-300 dark:border-green-800 bg-green-50 dark:bg-green-950/40 rounded-xl p-4 space-y-2 text-sm">
            <p>
              <strong>Copy the token for {secret.name} now.</strong> It is not shown again, and the
              panel keeps only a fingerprint of it.
            </p>
            <div className="flex items-center gap-2">
              <code className="break-all bg-white dark:bg-gray-900 rounded px-2 py-1">{secret.value}</code>
              <Button variant="outline" size="sm" onClick={() => navigator.clipboard.writeText(secret.value)}>
                <Copy size={14} />
              </Button>
            </div>
            <Button variant="outline" size="sm" onClick={() => setSecret(null)}>
              I have saved it
            </Button>
          </div>
        )}

        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm">
            <span className="block text-gray-600 dark:text-gray-400 mb-1">Name</span>
            <input
              className="border rounded-lg px-3 py-2 bg-transparent w-44"
              placeholder="laptop or opencode"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value.toLowerCase() })}
            />
          </label>
          <label className="text-sm">
            <span className="block text-gray-600 dark:text-gray-400 mb-1">Kind</span>
            <select
              className="border rounded-lg px-3 py-2 bg-transparent"
              value={form.kind}
              onChange={(e) => setForm({ ...form, kind: e.target.value })}
            >
              <option value="personal">Personal</option>
              <option value="agent">Agent</option>
            </select>
          </label>
          <label className="text-sm">
            <span className="block text-gray-600 dark:text-gray-400 mb-1">Expires in</span>
            <select
              className="border rounded-lg px-3 py-2 bg-transparent"
              value={form.days}
              onChange={(e) => setForm({ ...form, days: Number(e.target.value) })}
            >
              <option value={7}>7 days</option>
              <option value={30}>30 days</option>
              <option value={90}>90 days</option>
              <option value={365}>1 year</option>
            </select>
          </label>
          <Button disabled={!form.name || busy === 'create'} onClick={create}>
            <KeyRound size={15} className="mr-1.5" /> Create token
          </Button>
        </div>

        {tokens && tokens.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-gray-500">
                <tr>
                  <th className="py-2 pr-4 font-normal">Name</th>
                  <th className="py-2 pr-4 font-normal">Kind</th>
                  <th className="py-2 pr-4 font-normal">Owner</th>
                  <th className="py-2 pr-4 font-normal">Last used</th>
                  <th className="py-2 pr-4 font-normal">Expires</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {tokens.map((t) => (
                  <tr key={t.id} className={`border-t border-gray-200 dark:border-gray-800 ${live(t) ? '' : 'opacity-50'}`}>
                    <td className="py-2 pr-4 font-medium">{t.name}</td>
                    <td className="py-2 pr-4">{t.kind}</td>
                    <td className="py-2 pr-4">{t.owner}</td>
                    <td className="py-2 pr-4">{when(t.lastUsedAt)}</td>
                    <td className="py-2 pr-4">{t.revokedAt ? 'revoked' : when(t.expiresAt)}</td>
                    <td className="py-2 text-right">
                      {live(t) && (
                        <Button variant="outline" size="sm" disabled={busy === t.id} onClick={() => revoke(t)}>
                          Revoke
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Log */}
      <section className="space-y-3">
        <h2 className="text-lg font-medium">Log</h2>
        {entries && entries.length === 0 && <p className="text-sm text-gray-500">No changes recorded yet.</p>}
        {entries && entries.length > 0 && (
          // Its own scroller: the log only grows, and the tokens above it
          // should not scroll away to read it.
          <ul className="text-sm divide-y divide-gray-200 dark:divide-gray-800 border border-gray-200 dark:border-gray-800 rounded-lg px-4 max-h-[60vh] overflow-y-auto overscroll-contain">
            {entries.map((e) => (
              <li key={e.id} className="py-2 flex flex-wrap gap-x-3 gap-y-1">
                <span className="text-gray-500 tabular-nums">{when(e.at)}</span>
                <Who actor={e.actor} />
                <span>
                  <strong>{e.method}</strong> <code className="break-all">{e.path}</code>
                </span>
                {e.detail && <span className="text-gray-600 dark:text-gray-400">{e.detail}</span>}
                {e.tokenId && <span className="text-gray-500">token {e.tokenId}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
