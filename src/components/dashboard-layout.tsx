"use client";

import React, { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';
import DashboardNav from './dashboard-nav';
import SidebarNav from './sidebar-nav';
import KeyboardShortcuts from './keyboard-shortcuts';

export default function DashboardLayout({
  children
}: {
  children: React.ReactNode
}) {
  // On a phone the sidebar is a menu you open, not a column that takes half
  // the screen: approvals are made from a phone, so every page must fit one.
  const [menuOpen, setMenuOpen] = useState(false);
  const pathname = usePathname();
  useEffect(() => setMenuOpen(false), [pathname]);

  return (
    // Exactly the screen's height, not at least it: with min-h-screen the frame
    // grew with the page, so the window scrolled and took the sidebar with it.
    // Now only <main> scrolls; the top bar and sidebar stay put.
    <div className="flex flex-col h-dvh bg-white dark:bg-gray-950">
      <KeyboardShortcuts />
      <div className="bp-burnline shrink-0" aria-hidden />
      {/* Top Navigation Bar */}
      <DashboardNav />

      {/* Main Content with Sidebar */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Sidebar */}
        <div className="hidden md:block w-64 shrink-0 border-r border-gray-200 dark:border-gray-800/80 h-full overflow-y-auto bg-gray-50/60 dark:bg-gray-950">
          <SidebarNav />
        </div>
        {menuOpen && (
          <div className="md:hidden fixed inset-0 z-40 flex">
            <div className="w-72 max-w-[85vw] h-full overflow-y-auto border-r border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-950 bp-page">
              <div className="flex justify-end px-3 pt-3">
                <button aria-label="Close menu" className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800" onClick={() => setMenuOpen(false)}>
                  <X size={18} />
                </button>
              </div>
              <SidebarNav />
            </div>
            <button aria-label="Close menu" className="flex-1 bg-black/40" onClick={() => setMenuOpen(false)} />
          </div>
        )}

        {/* Main Content */}
        <main className="relative flex-1 min-w-0 overflow-y-auto bg-white dark:bg-gray-950">
          <div className="bp-backdrop" aria-hidden />
          {/* keyed by route, so each page rises in when it opens */}
          <div key={pathname} className="bp-page relative container max-w-7xl mx-auto px-4 py-4 md:px-6 md:py-8">
            <button
              className="md:hidden mb-4 inline-flex items-center gap-2 rounded-lg border border-gray-200 dark:border-gray-800 px-3 py-2 text-sm"
              onClick={() => setMenuOpen(true)}
            >
              <Menu size={16} /> Menu
            </button>
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
