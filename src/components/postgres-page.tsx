"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Archive,
  Check,
  AlertTriangle,
  Copy,
  Database,
  Globe,
  KeyRound,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  UserPlus,
} from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { StatCardsSkeleton } from "./skeletons";
import { StepProgress, useStepStream } from "./step-progress";
import { useLivePoll } from "@/lib/use-poll";

// Types mirror src/lib/postgres.ts. Kept local so this client bundle never
// imports the server module (it spawns processes).
interface Status {
  installed: boolean;
  version: string;
  major: string;
  initialized: boolean;
  running: boolean;
  port: number;
  bytes: number;
  databases: number;
  connections: number;
  schedule: string;
  offsite: boolean;
  keep: number;
  locales: string[];
}
interface DbUser {
  name: string;
  access: "owner" | "write" | "read" | "custom" | "other";
  managed: boolean;
  schemas?: string[];
}
interface Db {
  name: string;
  owner: string;
  bytes: number;
  connections: number;
  schemas: string[];
  users: DbUser[];
}
interface Backup {
  db: string;
  file: string;
  bytes: number;
  at: string;
}
interface PgState {
  status: Status;
  databases: Db[];
  backups: Backup[];
}

type Tab = "overview" | "databases" | "backups";
const TABS: Array<{ key: Tab; label: string }> = [
  { key: "overview", label: "Overview" },
  { key: "databases", label: "Databases" },
  { key: "backups", label: "Backups" },
];

export function humanBytes(n: number): string {
  if (!n) return "0 B";
  const u = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}

/** "" = the cluster default (C.UTF-8). Lists only locales installed on this machine. */
function LocaleSelect({
  locales,
  value,
  onChange,
}: {
  locales: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  if (!locales.length) return null;
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      title="Locale decides text sort order, full-text search and case-insensitive matching. When moving a database here, pick the one it had."
      className="border rounded-md px-2 py-2 text-sm bg-transparent dark:border-gray-700 font-mono"
    >
      <option value="">default locale (C.UTF-8)</option>
      {locales.map((l) => (
        <option key={l} value={l}>
          {l}
        </option>
      ))}
    </select>
  );
}

async function call<T = Record<string, unknown>>(
  url: string,
  init?: RequestInit & { json?: unknown },
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.json ? { "Content-Type": "application/json" } : undefined,
    body: init?.json ? JSON.stringify(init.json) : init?.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

/** A secret shown once, with copy — never kept in page state longer than needed. */
function Secret({ label, value, onClose }: { label: string; value: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 rounded-lg p-3 text-sm space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-amber-900 dark:text-amber-200">{label}</span>
        <button onClick={onClose} className="text-xs text-gray-500 hover:underline">
          Hide
        </button>
      </div>
      <div className="flex items-center gap-2">
        <code className="font-mono text-xs break-all whitespace-pre-wrap flex-1 select-all">{value}</code>
        <Button
          variant="outline"
          onClick={() => {
            navigator.clipboard.writeText(value).then(() => setCopied(true));
          }}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
        </Button>
      </div>
    </div>
  );
}

export default function PostgresPage({ initialTab }: { initialTab?: string }) {
  const [tab, setTab] = useState<Tab>(
    TABS.some((t) => t.key === initialTab) ? (initialTab as Tab) : "overview",
  );
  const [state, setState] = useState<PgState | null>(null);
  const [error, setError] = useState("");
  const [secret, setSecret] = useState<{ label: string; value: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setState(await call<PgState>("/api/postgres"));
      setError("");
    } catch (e) {
      setError(`could not load PostgreSQL state: ${(e as Error).message}`);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  useLivePoll(load, { activeMs: 15000 });

  const s = state?.status;
  const healthy = Boolean(s?.running);

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-start flex-wrap gap-4">
        <div>
          <h1 className="text-3xl font-display font-light tracking-tight flex items-center gap-3">
            <Database size={26} className="text-gray-500 dark:text-gray-400" />
            PostgreSQL
            {s?.initialized && (
              <span
                className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded border align-middle ${
                  healthy
                    ? "bg-green-50 dark:bg-green-950/50 text-green-700 dark:text-green-400 border-green-200 dark:border-green-900"
                    : "bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-400 border-red-200 dark:border-red-900"
                }`}
              >
                {healthy ? <Check size={12} /> : <AlertTriangle size={12} />}
                {healthy ? "running" : "stopped"}
              </span>
            )}
          </h1>
          <p className="text-gray-600 dark:text-gray-400 mt-2">
            One cluster on this machine for apps that outgrow SQLite. Each database gets its own
            owner, least-privilege app users, nightly backups, and an optional route through the
            tunnel — no open ports.
          </p>
        </div>
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {secret && <Secret {...secret} onClose={() => setSecret(null)} />}

      {!state && !error && <StatCardsSkeleton count={6} />}

      {state && !s?.running && <SetupCard status={s!} onDone={load} />}

      {state && s?.running && (
        <>
          <div className="border-b dark:border-gray-800">
            {TABS.map((t) => (
              <button
                key={t.key}
                onClick={() => setTab(t.key)}
                className={`py-2 px-3 text-sm font-medium -mb-px transition-colors ${
                  tab === t.key
                    ? "text-accent-600 dark:text-accent-400 border-b-2 border-accent-600 dark:border-accent-400"
                    : "text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          {tab === "overview" && <Overview state={state} onSecret={setSecret} />}
          {tab === "databases" && (
            <Databases state={state} reload={load} onSecret={setSecret} />
          )}
          {tab === "backups" && <Backups state={state} reload={load} onSecret={setSecret} />}
        </>
      )}
    </div>
  );
}

function SetupCard({ status, onDone }: { status: Status; onDone: () => void }) {
  const stream = useStepStream();
  const label = !status.installed
    ? `Install PostgreSQL ${status.major}`
    : !status.initialized
      ? "Create the cluster"
      : "Start PostgreSQL";
  return (
    <div className="border rounded-lg p-5 space-y-4">
      <div>
        <h2 className="text-lg font-medium">
          {status.initialized ? "PostgreSQL is not running" : "PostgreSQL is not set up yet"}
        </h2>
        <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
          Installs PostgreSQL {status.major} from the official PostgreSQL repository (Termux:
          its own package), creates one cluster under ~/apps/postgres listening only on
          127.0.0.1:{status.port} with TLS, runs it under pm2 and schedules nightly backups.
          Running it again is safe — it repairs rather than replaces.
        </p>
      </div>
      {!stream.state && (
        <Button
          onClick={async () => {
            await stream.start("/api/postgres/setup", { method: "POST" });
            onDone();
          }}
        >
          <Play size={14} className="mr-1.5" />
          {label}
        </Button>
      )}
      {stream.state && (
        <StepProgress
          state={stream.state}
          title="Setting up PostgreSQL"
          onRetry={() => stream.start("/api/postgres/setup", { method: "POST" }).then(onDone)}
        />
      )}
    </div>
  );
}

function Overview({
  state,
  onSecret,
}: {
  state: PgState;
  onSecret: (s: { label: string; value: string }) => void;
}) {
  const s = state.status;
  const [host, setHost] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  async function expose() {
    setBusy(true);
    setNote("Creating the Access app, DNS record and tunnel route…");
    try {
      const r = await call<{ accessClientId: string; accessClientSecret: string }>(
        "/api/postgres/expose",
        { method: "POST", json: { hostname: host } },
      );
      setNote(`Published ${host}. Copy the service token now — it is not shown again.`);
      onSecret({
        label: `Access service token for ${host} (Client ID, then Secret)`,
        value: `${r.accessClientId}\n${r.accessClientSecret}`,
      });
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-8">
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {(
          [
            ["Version", s.version || "—"],
            ["Databases", String(s.databases)],
            ["Size", humanBytes(s.bytes)],
            ["Connections", String(s.connections)],
            ["Nightly backup", s.schedule || "off"],
            ["Off-site copy", s.offsite ? "on" : "off"],
          ] as Array<[string, string]>
        ).map(([label, value]) => (
          <div key={label} className="border rounded-lg p-3.5">
            <div className="text-[11px] uppercase text-gray-500 dark:text-gray-400 font-semibold">
              {label}
            </div>
            <div className="text-base font-medium mt-1 tabular-nums truncate" title={value}>
              {value}
            </div>
          </div>
        ))}
      </div>

      <div className="border rounded-lg divide-y dark:divide-gray-800 text-sm">
        <div className="px-4 py-3 flex justify-between items-start flex-wrap gap-2">
          <div>
            <div className="text-gray-700 dark:text-gray-300">Internal</div>
            <div className="text-xs text-gray-500 dark:text-gray-400">
              Apps on this machine connect here. TLS is available; loopback needs none.
            </div>
          </div>
          <span className="font-mono">127.0.0.1:{s.port}</span>
        </div>
        <div className="px-4 py-3 space-y-2">
          <div className="text-gray-700 dark:text-gray-300 flex items-center gap-2">
            <Globe size={14} /> Reach it from outside
          </div>
          <div className="text-xs text-gray-500 dark:text-gray-400">
            Publishes a TCP route on this machine&apos;s tunnel behind a Cloudflare Access app that
            admits one service token — the setup Cloudflare Hyperdrive connects through. No port is
            opened. Use a hostname one level below your zone (e.g. db.example.com).
          </div>
          <div className="flex gap-2 flex-wrap">
            <Input
              placeholder="db.example.com"
              value={host}
              onChange={(e) => setHost(e.target.value)}
              className="max-w-xs font-mono"
            />
            <Button onClick={expose} disabled={busy || !host}>
              {busy ? <Loader2 size={14} className="animate-spin mr-1.5" /> : null}
              Publish
            </Button>
          </div>
          {note && <p className="text-xs text-gray-600 dark:text-gray-400">{note}</p>}
        </div>
      </div>
    </div>
  );
}

function Databases({
  state,
  reload,
  onSecret,
}: {
  state: PgState;
  reload: () => void;
  onSecret: (s: { label: string; value: string }) => void;
}) {
  const [name, setName] = useState("");
  const [locale, setLocale] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  async function act(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setErr("");
    try {
      await fn();
      reload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-end gap-2 flex-wrap">
        <div>
          <Label htmlFor="pg-new">New database</Label>
          <Input
            id="pg-new"
            placeholder="my_app"
            value={name}
            onChange={(e) => setName(e.target.value.toLowerCase())}
            className="font-mono max-w-xs"
          />
        </div>
        <LocaleSelect locales={state.status.locales} value={locale} onChange={setLocale} />
        <Button
          disabled={!name || busy === "create"}
          onClick={() =>
            act("create", async () => {
              const r = await call<{ url: string }>("/api/postgres/databases", {
                method: "POST",
                json: { name, ...(locale ? { locale } : {}) },
              });
              onSecret({ label: `Owner connection string for ${name}`, value: r.url });
              setName("");
            })
          }
        >
          <Plus size={14} className="mr-1.5" /> Create
        </Button>
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        Creates the database and its owner role ({"<name>"}_owner), closed to every other role.
        Run migrations as the owner; give the app a write or read user below.
      </p>
      {err && <p className="text-sm text-red-600 dark:text-red-400">{err}</p>}

      {state.databases.length === 0 && (
        <p className="text-sm text-gray-500">No databases yet.</p>
      )}

      {state.databases.map((db) => (
        <DatabaseCard
          key={db.name}
          db={db}
          busy={busy}
          act={act}
          onSecret={onSecret}
        />
      ))}
    </div>
  );
}

function DatabaseCard({
  db,
  busy,
  act,
  onSecret,
}: {
  db: Db;
  busy: string;
  act: (key: string, fn: () => Promise<void>) => void;
  onSecret: (s: { label: string; value: string }) => void;
}) {
  const [user, setUser] = useState("");
  const [access, setAccess] = useState<"write" | "read" | "custom">("write");
  // "" = every schema; otherwise the one schema the user is limited to.
  const [schema, setSchema] = useState("");

  return (
    <div className="border rounded-lg">
      <div className="px-4 py-3 flex justify-between items-center flex-wrap gap-2 border-b dark:border-gray-800">
        <div>
          <div className="font-mono font-medium">{db.name}</div>
          <div className="text-xs text-gray-500 dark:text-gray-400">
            {humanBytes(db.bytes)} · {db.connections} connections · schemas:{" "}
            {db.schemas.join(", ") || "—"}
          </div>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            disabled={busy === `backup:${db.name}`}
            onClick={() =>
              act(`backup:${db.name}`, async () => {
                await call("/api/postgres/backups", {
                  method: "POST",
                  json: { action: "run", db: db.name },
                });
              })
            }
          >
            <Archive size={13} className="mr-1.5" /> Back up now
          </Button>
          <Button
            variant="outline"
            disabled={busy === `drop:${db.name}`}
            onClick={() => {
              const typed = window.prompt(
                `Delete "${db.name}" and its users? A final backup is taken first and kept. Type the name to confirm.`,
              );
              if (typed !== db.name) return;
              act(`drop:${db.name}`, async () => {
                const r = await call<{ finalBackup: string }>(
                  `/api/postgres/databases?name=${db.name}&confirm=${typed}`,
                  { method: "DELETE" },
                );
                onSecret({ label: "Dropped. Final backup kept at", value: r.finalBackup });
              });
            }}
          >
            <Trash2 size={13} />
          </Button>
        </div>
      </div>

      <div className="divide-y dark:divide-gray-800 text-sm">
        {db.users.map((u) => (
          <div key={u.name} className="px-4 py-2 flex justify-between items-center gap-2">
            <div className="flex items-center gap-2">
              <span className="font-mono">{u.name}</span>
              <span className="text-[11px] px-1.5 py-0.5 rounded border text-gray-600 dark:text-gray-400">
                {u.access}
              </span>
              {u.schemas?.length ? (
                <span className="text-[11px] text-gray-500 dark:text-gray-400 font-mono">
                  {u.schemas.join(", ")} only
                </span>
              ) : null}
              {!u.managed && (
                <span className="text-[11px] text-gray-400">not managed by the panel</span>
              )}
            </div>
            {u.managed && (
              <div className="flex gap-1">
                <Button
                  variant="outline"
                  title="Show connection string"
                  onClick={() =>
                    act(`show:${u.name}`, async () => {
                      const r = await call<{ url: string }>(
                        `/api/postgres/users?db=${db.name}&user=${u.name}`,
                      );
                      onSecret({ label: `Connection string for ${u.name}`, value: r.url });
                    })
                  }
                >
                  <KeyRound size={13} />
                </Button>
                <Button
                  variant="outline"
                  title="Rotate password"
                  onClick={() => {
                    if (!window.confirm(`Rotate ${u.name}'s password? Apps using it stop connecting until updated.`)) return;
                    act(`rotate:${u.name}`, async () => {
                      const r = await call<{ url: string }>("/api/postgres/users", {
                        method: "PATCH",
                        json: { db: db.name, user: u.name },
                      });
                      onSecret({ label: `New connection string for ${u.name}`, value: r.url });
                    });
                  }}
                >
                  <RotateCcw size={13} />
                </Button>
                {u.access !== "owner" && (
                  <Button
                    variant="outline"
                    title="Remove user"
                    onClick={() => {
                      if (!window.confirm(`Remove ${u.name}?`)) return;
                      act(`rm:${u.name}`, async () => {
                        await call(`/api/postgres/users?db=${db.name}&user=${u.name}`, {
                          method: "DELETE",
                        });
                      });
                    }}
                  >
                    <Trash2 size={13} />
                  </Button>
                )}
              </div>
            )}
          </div>
        ))}
        <div className="px-4 py-3 flex items-end gap-2 flex-wrap">
          <Input
            placeholder={`${db.name}_app`}
            value={user}
            onChange={(e) => setUser(e.target.value.toLowerCase())}
            className="font-mono max-w-[220px]"
          />
          <select
            value={access}
            onChange={(e) => setAccess(e.target.value as "write" | "read" | "custom")}
            className="border rounded-md px-2 py-2 text-sm bg-transparent dark:border-gray-700"
          >
            <option value="write">read + write</option>
            <option value="read">read only</option>
            <option value="custom">custom — grants from your migrations</option>
          </select>
          {db.schemas.length > 1 && (
            <select
              value={schema}
              onChange={(e) => setSchema(e.target.value)}
              title="Limit the user to one schema; it also becomes the user's search_path"
              className="border rounded-md px-2 py-2 text-sm bg-transparent dark:border-gray-700 font-mono"
            >
              <option value="">all schemas</option>
              {db.schemas.map((sc) => (
                <option key={sc} value={sc}>
                  {sc} only
                </option>
              ))}
            </select>
          )}
          <Button
            variant="outline"
            disabled={!user || busy === `user:${db.name}`}
            onClick={() =>
              act(`user:${db.name}`, async () => {
                const r = await call<{ url: string }>("/api/postgres/users", {
                  method: "POST",
                  json: { db: db.name, user, access, ...(schema ? { schemas: [schema] } : {}) },
                });
                onSecret({ label: `Connection string for ${user}`, value: r.url });
                setUser("");
              })
            }
          >
            <UserPlus size={13} className="mr-1.5" /> Add user
          </Button>
        </div>
      </div>
    </div>
  );
}

function Backups({
  state,
  reload,
  onSecret,
}: {
  state: PgState;
  reload: () => void;
  onSecret: (s: { label: string; value: string }) => void;
}) {
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [restoreLocale, setRestoreLocale] = useState("");
  const [off, setOff] = useState({
    endpoint: "",
    bucket: "",
    prefix: "postgres/",
    region: "auto",
    accessKeyId: "",
    secretAccessKey: "",
  });

  async function act(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setErr("");
    try {
      await fn();
      reload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex justify-between items-center flex-wrap gap-2">
        <p className="text-sm text-gray-600 dark:text-gray-400">
          pg_dump custom format, {state.status.schedule ? `nightly at "${state.status.schedule}"` : "no schedule"},
          keeping the newest {state.status.keep} per database
          {state.status.offsite ? ", each also copied off-site." : ". Off-site copy is off."}
        </p>
        <Button
          variant="outline"
          disabled={busy === "all"}
          onClick={() =>
            act("all", async () => {
              await call("/api/postgres/backups", { method: "POST", json: { action: "run" } });
            })
          }
        >
          {busy === "all" ? <Loader2 size={13} className="animate-spin mr-1.5" /> : <Archive size={13} className="mr-1.5" />}
          Back up everything now
        </Button>
      </div>
      {err && <p className="text-sm text-red-600 dark:text-red-400">{err}</p>}

      {state.status.locales.length > 0 && (
        <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400 flex-wrap">
          Restore with locale
          <LocaleSelect
            locales={state.status.locales}
            value={restoreLocale}
            onChange={setRestoreLocale}
          />
          <span className="text-xs">— match the database the dump came from.</span>
        </div>
      )}

      <div className="border rounded-lg divide-y dark:divide-gray-800 text-sm">
        {state.backups.length === 0 && <div className="px-4 py-3 text-gray-500">No backups yet.</div>}
        {state.backups.map((b) => (
          <div key={b.file} className="px-4 py-2 flex justify-between items-center gap-2 flex-wrap">
            <div>
              <span className="font-mono">{b.file}</span>
              <span className="text-xs text-gray-500 ml-2">
                {humanBytes(b.bytes)} · {new Date(b.at).toLocaleString()}
              </span>
            </div>
            <Button
              variant="outline"
              disabled={busy === b.file}
              onClick={() => {
                const target = window.prompt(
                  `Restore ${b.file} into a NEW database (existing databases are never overwritten). Name:`,
                  `${b.db}_restored`,
                );
                if (!target) return;
                act(b.file, async () => {
                  const r = await call<{ url: string }>("/api/postgres/backups", {
                    method: "POST",
                    json: {
                      action: "restore",
                      db: b.db,
                      file: b.file,
                      target,
                      ...(restoreLocale ? { locale: restoreLocale } : {}),
                    },
                  });
                  onSecret({ label: `Restored into ${target}. Owner connection string`, value: r.url });
                });
              }}
            >
              <RotateCcw size={13} className="mr-1.5" /> Restore as new
            </Button>
          </div>
        ))}
      </div>

      <div className="border rounded-lg p-4 space-y-3">
        <h3 className="font-medium">Off-site copy</h3>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Any S3-compatible bucket — Cloudflare R2, Garage on another machine, AWS. A backup on the
          same disk does not survive the disk. Keys are written to a 0600 file and never shown
          again.
        </p>
        <div className="grid md:grid-cols-3 gap-2">
          {(
            [
              ["endpoint", "https://<account>.r2.cloudflarestorage.com"],
              ["bucket", "bucket"],
              ["prefix", "postgres/"],
              ["region", "auto"],
              ["accessKeyId", "Access key ID"],
              ["secretAccessKey", "Secret access key"],
            ] as Array<[keyof typeof off, string]>
          ).map(([k, ph]) => (
            <Input
              key={k}
              type={k === "secretAccessKey" ? "password" : "text"}
              placeholder={ph}
              value={off[k]}
              onChange={(e) => setOff({ ...off, [k]: e.target.value })}
              className="font-mono text-xs"
              autoComplete="off"
            />
          ))}
        </div>
        <div className="flex gap-2">
          <Button
            disabled={busy === "offsite"}
            onClick={() =>
              act("offsite", async () => {
                await call("/api/postgres/offsite", { method: "POST", json: off });
                setOff({ ...off, accessKeyId: "", secretAccessKey: "" });
              })
            }
          >
            Save
          </Button>
          {state.status.offsite && (
            <Button
              variant="outline"
              onClick={() =>
                act("offsite-off", async () => {
                  await call("/api/postgres/offsite", { method: "DELETE" });
                })
              }
            >
              Turn off
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
