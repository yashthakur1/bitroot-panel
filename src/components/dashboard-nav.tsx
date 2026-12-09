"use client";

import React from 'react';
import Link from 'next/link';
import { Plus, Settings, ShieldCheck, LogOut } from 'lucide-react';
import ThemeToggle from './theme-toggle';
import Logo from './logo';

// Fetched once per page session rather than per mount: the nav renders on every
// route and the answer cannot change without the process restarting.
let serverPromise: Promise<{ name: string; platform: string }> | null = null;
function serverInfo() {
  if (!serverPromise) {
    serverPromise = fetch('/api/server-name')
      .then((r) => r.json())
      .catch(() => ({ name: '', platform: '' }));
  }
  return serverPromise;
}

// Same shape as serverInfo: the signed-in identity cannot change without the
// process restarting, so it is fetched once rather than on every nav mount.
let mePromise: Promise<{ email: string; name: string; configured: boolean }> | null = null;
function me() {
  if (!mePromise) {
    mePromise = fetch('/api/me')
      .then((r) => r.json())
      .catch(() => ({ email: '', name: 'Administrator', configured: false }));
  }
  return mePromise;
}

// Replaces a hardcoded "Dev Server" badge whose tooltip named one specific
// phone. Now it names the machine you are actually looking at, which is the
// thing worth knowing when the same panel runs on more than one.
function ServerBadge() {
  const [info, setInfo] = React.useState<{ name: string; platform: string } | null>(null);
  React.useEffect(() => {
    let live = true;
    serverInfo().then((d) => live && setInfo(d));
    return () => {
      live = false;
    };
  }, []);

  // Render nothing until it is known: a badge that briefly reads "loading" is
  // worse than one that simply appears.
  if (!info?.name) return null;

  return (
    <span
      title={info.platform}
      className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-1 rounded border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 text-gray-500 dark:text-gray-400"
    >
      {info.name}
    </span>
  );
}

export default function DashboardNav() {
  return (
    <header className="relative z-20 border-b border-gray-200 dark:border-gray-800/80 bg-white/80 dark:bg-gray-950/80 backdrop-blur-xl backdrop-saturate-150">
      <div className="flex items-center justify-between h-14 px-4">
        <div className="flex items-center gap-2.5">
          <Link
            href="/dashboard"
            aria-label="BitPanel home"
            className="group flex items-center gap-2 text-gray-900 dark:text-gray-100"
          >
            <Logo size={22} className="text-accent-600 dark:text-accent-400 transition-transform duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover:-rotate-6 group-hover:scale-110" />
            <span className="font-display font-medium">BitPanel</span>
          </Link>
          <ServerBadge />
        </div>

        <div className="flex items-center space-x-2">
          <Link href="/dashboard/new-service">
            <button className="group flex items-center bg-gray-900 text-white dark:bg-gray-100 dark:text-gray-950 hover:bg-gray-800 dark:hover:bg-white rounded-lg px-2.5 py-1.5 transition-[background-color,transform,box-shadow] active:scale-95 hover:shadow-[0_6px_18px_-8px_rgba(14,112,255,0.7)]">
              <Plus className="h-4 w-4 mr-1 transition-transform duration-300 group-hover:rotate-90" />
              <span className="text-sm font-medium">New</span>
            </button>
          </Link>
          <ThemeToggle />
          <ProfileMenu />
        </div>
      </div>
    </header>
  );
}

function ProfileMenu() {
  const [who, setWho] = React.useState<{
    email: string;
    name: string;
    configured: boolean;
  } | null>(null);

  React.useEffect(() => {
    let live = true;
    me().then((d) => live && setWho(d));
    return () => {
      live = false;
    };
  }, []);

  // The avatar letter was hardcoded to "Y" — right on this machine by accident,
  // wrong on anyone else's.
  const initial = (who?.name?.trim()?.[0] ?? who?.email?.[0] ?? 'A').toUpperCase();

  async function signOut() {
    await fetch('/api/logout', { method: 'POST' }).catch(() => {});
    window.location.href = '/';
  }

  return (
    <div className="relative group">
      <button aria-label="Profile" className="w-10 h-10 flex items-center justify-center">
        <div className="w-8 h-8 rounded-full flex items-center justify-center transition-transform group-hover:scale-105 bg-[conic-gradient(from_200deg,#0e70ff,#5b6cff,#ff7a2f,#0e70ff)] p-[2px]"><div className="w-full h-full rounded-full bg-accent-600 flex items-center justify-center">
          <span className="text-white font-medium text-sm">{initial}</span>
        </div></div>
      </button>

      {/* pt-2 keeps the hover area contiguous between avatar and card */}
      <div className="hidden group-hover:block absolute right-0 top-full pt-2 z-50">
        <div className="bounce-in w-64 rounded-2xl bg-white/95 dark:bg-gray-900/95 backdrop-blur-xl border border-gray-200 dark:border-gray-800 shadow-[0_8px_24px_rgba(0,0,0,0.10),0_2px_6px_rgba(0,0,0,0.06)] p-2">
          <div className="flex items-center gap-3 p-3">
            <div className="w-10 h-10 bg-accent-600 rounded-full flex items-center justify-center shrink-0">
              <span className="text-white font-medium">{initial}</span>
            </div>
            <div className="min-w-0">
              <div className="font-medium text-gray-900 dark:text-gray-100 text-sm">
                {who?.name ?? 'Administrator'}
                <span className="ml-2 text-[10px] font-semibold uppercase bg-accent-50 dark:bg-accent-950/40 text-accent-600 dark:text-accent-400 border border-accent-200 dark:border-accent-800 px-1.5 py-0.5 rounded-full align-middle">
                  admin
                </span>
              </div>
              <div className="text-xs text-gray-500 dark:text-gray-400 truncate">
                {who?.email || (who ? 'No email identity set' : '\u00a0')}
              </div>
            </div>
          </div>
          <div className="h-px bg-gray-100 dark:bg-gray-800 mx-2 my-1" />
          <nav className="text-sm">
            <Link
              href="/dashboard/config"
              className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
            >
              <Settings size={15} className="text-gray-500 dark:text-gray-400" /> Config
            </Link>
            <Link
              href="/dashboard/iam"
              className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
            >
              <ShieldCheck size={15} className="text-gray-500 dark:text-gray-400" /> IAM
            </Link>
          </nav>
          <div className="h-px bg-gray-100 dark:bg-gray-800 mx-2 my-1" />
          <button
            onClick={signOut}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
          >
            <LogOut size={15} /> Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
