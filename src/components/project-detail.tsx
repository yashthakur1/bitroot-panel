"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { StepProgress, useStepStream } from '@/components/step-progress';
import { useLivePoll } from '@/lib/use-poll';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { humanUptime, StatusBadge, type Project } from './project-list';
import { Shimmer, StatCardsSkeleton } from './skeletons';
import RemoveDialog, { type RemoveOptions } from './remove-dialog';
import { isPanelStack, type Deploy } from '@/lib/deploys';

type Tab = 'overview' | 'logs' | 'environment' | 'releases';

export default function ProjectDetail({
  name,
  initialTab,
}: {
  name: string;
  initialTab?: string;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>(
    initialTab === 'logs' || initialTab === 'environment' || initialTab === 'releases'
      ? initialTab
      : 'overview',
  );
  const [loaded, setLoaded] = useState(false);
  const [project, setProject] = useState<Project | null>(null);
  const [busyAction, setBusyAction] = useState('');
  const [actionOutput, setActionOutput] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/projects');
    if (!res.ok) return;
    const data = await res.json();
    setProject(
      (data.projects as Project[]).find((p) => p.name === name) ?? null,
    );
    setLoaded(true);
  }, [name]);

  useEffect(() => {
    load();
  }, [load]);
  useLivePoll(load);

  // Deploy streams; every other action still answers with JSON.
  const deployStream = useStepStream();

  // A deploy keeps running on the server when this page goes away; coming
  // back to the page mid-deploy attaches to its log rather than showing nothing.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await fetch(`/api/projects/${name}/deploys`).catch(() => null);
      if (!res?.ok || cancelled) return;
      const { deploys } = (await res.json()) as { deploys: Deploy[] };
      const live = deploys[0]?.state === 'running' ? deploys[0] : null;
      if (!live || cancelled) return;
      setBusyAction('deploy');
      try {
        await deployStream.start(`/api/projects/${name}/deploys?follow=${encodeURIComponent(live.id)}`);
      } catch {
        // page left; the deploy carries on regardless
      } finally {
        if (!cancelled) {
          setBusyAction('');
          load();
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);

  async function deploy() {
    setBusyAction('deploy');
    setActionOutput('');
    try {
      await deployStream.start(`/api/projects/${name}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'deploy' }),
      });
    } catch (e) {
      setActionOutput(`failed: ${(e as Error).message}`);
    } finally {
      setBusyAction('');
      load();
    }
  }

  async function removeWith(opts: RemoveOptions) {
    setBusyAction('remove');
    setActionOutput('Removing…');
    try {
      const res = await fetch(`/api/projects/${name}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'remove', ...opts }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        router.push('/dashboard');
        return;
      }
      setActionOutput(data.output ?? data.error ?? `HTTP ${res.status}`);
    } catch (e) {
      setActionOutput(`failed: ${(e as Error).message}`);
    } finally {
      setBusyAction('');
      setConfirmRemove(false);
    }
  }

  async function runAction(action: string) {
    setBusyAction(action);
    setActionOutput(`Running ${action}…`);
    try {
      const res = await fetch(`/api/projects/${name}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      setActionOutput(data.output ?? data.error ?? `HTTP ${res.status}`);
      if (action === 'remove' && res.ok) {
        router.push('/dashboard');
        return;
      }
      load();
    } catch (e) {
      setActionOutput(`failed: ${(e as Error).message}`);
    } finally {
      setBusyAction('');
      setConfirmRemove(false);
    }
  }

  // Project not in the list and no action in flight: it was removed.
  if (loaded && !project && !busyAction) {
    return (
      <div className="fade-in-up flex flex-col items-center justify-center py-24 text-center">
        <div className="w-12 h-12 rounded-full bg-gray-100 dark:bg-gray-800 flex items-center justify-center mb-4">
          <ExternalLink size={20} className="text-gray-400" />
        </div>
        <h1 className="text-xl font-display font-medium mb-1">&quot;{name}&quot; doesn&apos;t exist</h1>
        <p className="text-gray-500 dark:text-gray-400 text-sm mb-6">
          It may have been removed, or the name changed.
        </p>
        <Button className="min-w-40" onClick={() => router.push('/dashboard')}>
          Back to projects
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {confirmRemove && (
        <RemoveDialog
          name={name}
          kind="project"
          hosts={project?.url ? [project.url.replace('https://', '')] : []}
          filesPath={`~/apps/${name}`}
          repoPath={`~/repos/${name}.git`}
          busy={busyAction === 'remove'}
          onCancel={() => setConfirmRemove(false)}
          onConfirm={(opts) => removeWith(opts)}
        />
      )}
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-3xl font-display font-light tracking-tight">{name}</h1>
          <div className="flex items-center gap-4 mt-2">
            {project && <StatusBadge status={project.status} />}
            {project?.url && (
              <a
                href={project.url}
                target="_blank"
                rel="noreferrer"
                className="text-accent-600 dark:text-accent-400 hover:underline text-sm inline-flex items-center gap-1"
              >
                {project.url.replace('https://', '')}
                <ExternalLink size={12} />
              </a>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {/* Deploys run detached on the server (project deploy-bg); this
              button starts one and the page follows its log. See the action
              route for why: on 2026-09-05 an in-request deploy stopped pm2. */}
          <Button
            className="bg-black text-white hover:bg-black/90 dark:bg-white dark:text-black dark:hover:bg-gray-200"
            disabled={!!busyAction || isPanelStack(name)}
            onClick={deploy}
            title={
              isPanelStack(name)
                ? 'Part of the panel itself — update it with npx bitpanel@latest update'
                : 'Pull the latest commit on this branch, install, build and restart. Runs on the server, so closing this page does not stop it.'
            }
          >
            {busyAction === 'deploy' ? 'Deploying…' : 'Deploy'}
          </Button>
          <Button variant="outline" disabled={!!busyAction} onClick={() => runAction('restart')}>
            {busyAction === 'restart' ? 'Restarting…' : 'Restart'}
          </Button>
          {project?.status === 'online' ? (
            <Button variant="outline" disabled={!!busyAction} onClick={() => runAction('stop')}>
              {busyAction === 'stop' ? 'Stopping…' : 'Stop'}
            </Button>
          ) : (
            <Button variant="outline" disabled={!!busyAction} onClick={() => runAction('start')}>
              {busyAction === 'start' ? 'Starting…' : 'Start'}
            </Button>
          )}
          {(
            <Button
              variant="outline"
              className="text-red-600 dark:text-red-400"
              disabled={!!busyAction}
              onClick={() => setConfirmRemove(true)}
            >
              Remove
            </Button>
          )}
        </div>
      </div>

      <div className="border-b">
        {(['overview', 'logs', 'environment', 'releases'] as Tab[]).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`py-2 px-3 text-sm font-medium capitalize -mb-px ${
              tab === t
                ? 'text-accent-600 dark:text-accent-400 border-b-2 border-accent-600'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {deployStream.state && (
        <div className="mb-6">
          <StepProgress
            state={deployStream.state}
            title="Deploy output"
            details={[
              { label: 'Project', value: name },
              ...(project?.port ? [{ label: 'Port', value: String(project.port) }] : []),
            ]}
            onRetry={deploy}
            retryLabel="Deploy again"
          />
        </div>
      )}

      {tab === 'overview' && <Overview project={project} actionOutput={actionOutput} />}
      {tab === 'logs' && <Logs name={name} />}
      {tab === 'environment' && <EnvEditor name={name} />}
      {tab === 'releases' && <Releases name={name} />}
    </div>
  );
}

function Overview({ project, actionOutput }: { project: Project | null; actionOutput: string }) {
  if (!project) return <StatCardsSkeleton count={6} />;
  const stats: Array<[string, string]> = [
    ['Status', project.status],
    ['Port', project.port ? String(project.port) : '—'],
    ['CPU', `${project.cpu}%`],
    ['Memory', project.memoryMb ? `${project.memoryMb} MB` : '—'],
    ['Uptime', humanUptime(project.uptimeMs)],
    ['Restarts', String(project.restarts)],
  ];
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        {stats.map(([label, value]) => (
          <div key={label} className="border rounded-lg p-4">
            <div className="text-xs uppercase text-gray-500 dark:text-gray-400 font-semibold">{label}</div>
            <div className="text-lg font-medium mt-1">{value}</div>
          </div>
        ))}
      </div>
      {actionOutput && (
        <div>
          <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2">Last action output</h3>
          <pre className="bg-black text-gray-100 font-mono text-xs rounded-md p-4 overflow-auto max-h-80 whitespace-pre-wrap">
            {actionOutput}
          </pre>
        </div>
      )}
    </div>
  );
}

function Logs({ name }: { name: string }) {
  const [logs, setLogs] = useState('');
  const [lines, setLines] = useState(200);
  const [auto, setAuto] = useState(false);
  const [loading, setLoading] = useState(false);
  const boxRef = useRef<HTMLPreElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/projects/${name}/logs?lines=${lines}`);
      const data = await res.json().catch(() => ({}));
      setLogs(data.logs ?? data.error ?? `HTTP ${res.status}`);
      requestAnimationFrame(() => {
        boxRef.current?.scrollTo(0, boxRef.current.scrollHeight);
      });
    } finally {
      setLoading(false);
    }
  }, [name, lines]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!auto) return;
    const t = setInterval(load, 6000);
    return () => clearInterval(t);
  }, [auto, load]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <select
            value={lines}
            onChange={(e) => setLines(Number(e.target.value))}
            className="border border-gray-200 dark:border-gray-700 rounded-md px-2 py-1.5 text-sm bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-200"
          >
            {[100, 200, 500, 1000].map((n) => (
              <option key={n} value={n}>
                last {n} lines
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
            <input
              type="checkbox"
              className="accent-accent-600"
              checked={auto}
              onChange={(e) => setAuto(e.target.checked)}
            />
            auto-refresh
          </label>
        </div>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          <RefreshCw className={`h-4 w-4 mr-1 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>
      {!logs && loading ? (
        <div className="border rounded-md p-4 h-[500px] space-y-3">
          {Array.from({ length: 12 }).map((_, i) => (
            <Shimmer key={i} className={`h-3 ${i % 3 === 0 ? 'w-2/3' : i % 3 === 1 ? 'w-1/2' : 'w-5/6'}`} />
          ))}
        </div>
      ) : (
        <pre
          ref={boxRef}
          className="bg-black text-gray-100 font-mono text-xs rounded-md p-4 h-[500px] overflow-auto whitespace-pre-wrap"
        >
          {logs || 'No logs.'}
        </pre>
      )}
    </div>
  );
}

function EnvEditor({ name }: { name: string }) {
  const [vars, setVars] = useState<Array<{ key: string; value: string }>>([]);
  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');
  const [restart, setRestart] = useState(true);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/projects/${name}/env`);
    const data = await res.json().catch(() => ({}));
    if (res.ok) setVars(data.vars ?? []);
  }, [name]);

  useEffect(() => {
    load();
  }, [load]);

  async function save(toSave: Array<{ key: string; value: string }>) {
    setBusy(true);
    setStatus('Saving…');
    try {
      const res = await fetch(`/api/projects/${name}/env`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vars: toSave, restart }),
      });
      const data = await res.json().catch(() => ({}));
      setStatus(res.ok ? 'Saved.' : (data.error ?? 'save failed'));
      if (res.ok) {
        setNewKey('');
        setNewValue('');
        load();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 max-w-3xl">
      <p className="text-sm text-gray-600 dark:text-gray-400">
        Values are written to the project&apos;s <code>.env</code> file on the server.
      </p>

      {vars.map((v, i) => (
        <div key={v.key} className="flex items-center gap-2">
          <Input value={v.key} disabled className="w-56 font-mono text-sm" />
          <Input
            value={v.value}
            onChange={(e) =>
              setVars(vars.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))
            }
            className="flex-1 font-mono text-sm"
          />
        </div>
      ))}

      <div className="flex items-center gap-2">
        <Input
          placeholder="NEW_KEY"
          value={newKey}
          onChange={(e) => setNewKey(e.target.value)}
          className="w-56 font-mono text-sm"
        />
        <Input
          placeholder="value"
          value={newValue}
          onChange={(e) => setNewValue(e.target.value)}
          className="flex-1 font-mono text-sm"
        />
      </div>

      <div className="flex items-center gap-4">
        <Button
          className="bg-black text-white hover:bg-black/90 dark:bg-white dark:text-black dark:hover:bg-gray-200"
          disabled={busy}
          onClick={() => {
            const toSave = [...vars];
            if (newKey) toSave.push({ key: newKey, value: newValue });
            if (toSave.length) save(toSave);
          }}
        >
          {busy ? 'Saving…' : 'Save changes'}
        </Button>
        <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
          <input
            type="checkbox"
            checked={restart}
            onChange={(e) => setRestart(e.target.checked)}
          />
          restart after save
        </label>
        {status && <span className="text-sm text-gray-600 dark:text-gray-400">{status}</span>}
      </div>
    </div>
  );
}

interface ReleaseRow {
  id: string;
  current: boolean;
  builtAt: string;
  commit: string;
}

// Zero-downtime deploys: each deploy builds in its own folder and nginx only
// switches once the new build answers. Kept builds can be put back instantly.
function Releases({ name }: { name: string }) {
  const [data, setData] = useState<{ enabled: boolean; status: string; releases: ReleaseRow[] } | null>(null);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    const res = await fetch(`/api/projects/${name}/releases`);
    const d = await res.json().catch(() => ({}));
    if (res.ok) setData(d);
    else setMessage(d.error ?? 'could not load releases');
  }, [name]);

  useEffect(() => {
    load();
  }, [load]);

  async function act(action: string, id?: string) {
    setBusy(id ?? action);
    setMessage('');
    try {
      const res = await fetch(`/api/projects/${name}/releases`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, id }),
      });
      const d = await res.json().catch(() => ({}));
      setMessage(res.ok ? (action === 'rollback' ? `Rolled back to ${id}.` : (d.output ?? 'Done.')) : (d.error ?? d.output ?? 'failed'));
      await load();
    } finally {
      setBusy('');
    }
  }

  if (!data) return <Shimmer className="h-24 w-full max-w-3xl" />;

  return (
    <div className="space-y-4 max-w-3xl">
      <div className="flex items-start justify-between gap-4 rounded-xl border p-4">
        <div>
          <div className="text-sm font-medium">
            Zero-downtime deploys {data.enabled ? 'on' : 'off'}
          </div>
          <p className="text-xs text-gray-600 dark:text-gray-400 mt-1 max-w-xl">
            {data.enabled
              ? 'Each deploy builds in its own folder and starts beside the live one; nginx switches over only once it answers. A failed build changes nothing.'
              : 'Deploys rebuild in place and restart, so the service is briefly unavailable. Turning this on moves the port behind nginx at the next deploy (a sub-second handover, once).'}
          </p>
        </div>
        <Button
          variant="outline"
          disabled={!!busy}
          onClick={() => act(data.enabled ? 'disable' : 'enable')}
        >
          {busy === 'enable' || busy === 'disable' ? 'Working…' : data.enabled ? 'Turn off' : 'Turn on'}
        </Button>
      </div>

      {data.enabled && (
        <div className="rounded-xl border divide-y">
          {data.releases.length === 0 && (
            <div className="p-4 text-sm text-gray-600 dark:text-gray-400">
              No releases yet. The next deploy creates the first one.
            </div>
          )}
          {data.releases.map((r) => (
            <div key={r.id} className="flex items-center gap-3 p-3 text-sm">
              <code className="font-mono text-xs">{r.commit}</code>
              <span className="text-gray-600 dark:text-gray-400 tabular-nums">
                {new Date(r.builtAt).toLocaleString()}
              </span>
              <span className="ml-auto">
                {r.current ? (
                  <span className="text-xs font-medium text-accent-600 dark:text-accent-400">live</span>
                ) : (
                  <Button variant="outline" disabled={!!busy} onClick={() => act('rollback', r.id)}>
                    {busy === r.id ? 'Switching…' : 'Make live'}
                  </Button>
                )}
              </span>
            </div>
          ))}
        </div>
      )}

      {message && (
        <pre className="text-xs whitespace-pre-wrap rounded-lg bg-gray-50 dark:bg-gray-900 p-3">{message}</pre>
      )}
    </div>
  );
}
