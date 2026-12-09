"use client";

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Box, Cloud, Database, Github, HardDrive, Laptop, PanelsTopLeft, Plus, Recycle, Server, Settings, ShieldCheck, Activity, GitBranch, Cylinder, Network } from 'lucide-react';

interface Item {
  name: string;
  href: string;
  icon: React.ReactNode;
  match: (p: string) => boolean;
}

// Create actions sit above the navigation: they are things you *do*, not
// places you go.
const CREATE: Item[] = [
  {
    name: 'New project',
    href: '/dashboard/new-service',
    icon: <Plus size={16} />,
    match: (p) => p.startsWith('/dashboard/new-service'),
  },
  {
    name: 'New static site',
    href: '/dashboard/new-static',
    icon: <Plus size={16} />,
    match: (p) => p.startsWith('/dashboard/new-static'),
  },
];

const GROUPS: Array<{ title: string; items: Item[] }> = [
  {
    title: 'Deploy',
    items: [
      {
        name: 'Services',
        href: '/dashboard',
        icon: <Server size={18} />,
        match: (p) => p === '/dashboard' || p.startsWith('/dashboard/services'),
      },
      {
        name: 'Projects',
        href: '/dashboard/projects',
        icon: <Box size={18} />,
        match: (p) => p.startsWith('/dashboard/projects'),
      },
      {
        name: 'Static sites',
        href: '/dashboard/static',
        icon: <PanelsTopLeft size={18} />,
        match: (p) => p.startsWith('/dashboard/static'),
      },
      {
        name: 'Pipelines',
        href: '/dashboard/pipelines',
        icon: <GitBranch size={18} />,
        match: (p) => p.startsWith('/dashboard/pipelines'),
      },
    ],
  },
  {
    title: 'Infrastructure',
    items: [
      {
        name: 'Git connections',
        href: '/dashboard/git',
        icon: <Github size={18} />,
        match: (p) => p.startsWith('/dashboard/git'),
      },
      {
        name: 'PocketBase',
        href: '/dashboard/pocketbase',
        icon: <Database size={18} />,
        match: (p) => p.startsWith('/dashboard/pocketbase'),
      },
      {
        name: 'PostgreSQL',
        href: '/dashboard/postgres',
        icon: <Cylinder size={18} />,
        match: (p) => p.startsWith('/dashboard/postgres'),
      },
      {
        name: 'Storage',
        href: '/dashboard/storage',
        icon: <HardDrive size={18} />,
        match: (p) => p.startsWith('/dashboard/storage'),
      },
      {
        name: 'Routes',
        href: '/dashboard/tunnel',
        icon: <Cloud size={18} />,
        match: (p) => p.startsWith('/dashboard/tunnel'),
      },
      {
        name: 'IAM',
        href: '/dashboard/iam',
        icon: <ShieldCheck size={18} />,
        match: (p) => p.startsWith('/dashboard/iam'),
      },
    ],
  },
  {
    title: 'System',
    items: [
      {
        name: 'Devices',
        href: '/dashboard/devices',
        icon: <Laptop size={18} />,
        match: (p) => p.startsWith('/dashboard/devices'),
      },
      {
        name: 'Ports',
        href: '/dashboard/ports',
        icon: <Network size={18} />,
        match: (p) => p.startsWith('/dashboard/ports'),
      },
      {
        name: 'Activity',
        href: '/dashboard/activity',
        icon: <Activity size={18} />,
        match: (p) => p.startsWith('/dashboard/activity'),
      },
      {
        name: 'Residue',
        href: '/dashboard/residue',
        icon: <Recycle size={18} />,
        match: (p) => p.startsWith('/dashboard/residue'),
      },
      {
        name: 'Config',
        href: '/dashboard/config',
        icon: <Settings size={18} />,
        match: (p) => p.startsWith('/dashboard/config'),
      },
    ],
  },
];

export default function SidebarNav() {
  const pathname = usePathname();

  return (
    <div className="w-full h-full">
      <div className="flex flex-col h-full py-3">
        {/* Create */}
        <nav className="px-2 space-y-1">
          {CREATE.map((item) => (
            <Link
              key={item.name}
              href={item.href}
              className={`group flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors ${
                item.match(pathname)
                  ? 'bg-accent-50 dark:bg-accent-950/50 text-accent-700 dark:text-accent-300 font-medium'
                  : 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-900'
              }`}
            >
              <span className="text-gray-400 dark:text-gray-500 transition-transform duration-300 group-hover:rotate-90 group-hover:text-accent-600 dark:group-hover:text-accent-400">{item.icon}</span>
              {item.name}
            </Link>
          ))}
        </nav>

        <div className="h-px bg-gray-100 dark:bg-gray-800 mx-4 my-3" />

        {/* Navigation */}
        <div className="flex-1 space-y-5">
          {GROUPS.map((group) => (
            <div key={group.title}>
              <h3 className="px-5 mb-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-gray-400 dark:text-gray-500">
                {group.title}
              </h3>
              <nav className="px-2 space-y-0.5">
                {group.items.map((item) => (
                  <Link
                    key={item.name}
                    href={item.href}
                    className={`group relative flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-[background-color,color,transform] duration-200 ${
                      item.match(pathname)
                        ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 font-medium shadow-[0_1px_2px_rgba(9,9,11,0.06),0_0_0_1px_rgba(9,9,11,0.05)] dark:shadow-[0_0_0_1px_rgba(255,255,255,0.06),0_8px_20px_-12px_rgba(14,112,255,0.6)]'
                        : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100 hover:bg-gray-100/80 dark:hover:bg-gray-900/70 hover:translate-x-0.5'
                    }`}
                  >
                    {item.match(pathname) && (
                      <span aria-hidden className="absolute left-0 top-1/2 -translate-y-1/2 h-4 w-[3px] rounded-r-full bg-gradient-to-b from-accent-500 to-ember-500 bp-page" />
                    )}
                    <span
                      className={
                        item.match(pathname)
                          ? 'text-accent-600 dark:text-accent-400'
                          : 'text-gray-400 dark:text-gray-500 transition-colors group-hover:text-gray-600 dark:group-hover:text-gray-300'
                      }
                    >
                      {item.icon}
                    </span>
                    {item.name}
                  </Link>
                ))}
              </nav>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
