"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Layers, Settings } from "lucide-react";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isCampaigns = pathname === "/" || pathname.startsWith("/campaigns");
  const isSettings = pathname.startsWith("/settings");

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      <aside className="hidden w-56 shrink-0 border-r border-slate-200 bg-white md:flex md:flex-col">
        <div className="flex h-16 items-center px-6">
          <Link href="/" className="text-xl font-bold tracking-tight text-slate-900">
            roister
          </Link>
        </div>
        <nav className="flex-1 space-y-1 px-3 py-2">
          <Link
            href="/"
            className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              isCampaigns
                ? "bg-blue-50 text-blue-600"
                : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            <Layers className="h-4 w-4" />
            Campaigns
          </Link>
          <Link
            href="/settings"
            className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              isSettings
                ? "bg-blue-50 text-blue-600"
                : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            <Settings className="h-4 w-4" />
            Settings
          </Link>
        </nav>
        <div className="border-t border-slate-100 px-5 py-3 text-xs text-slate-400">
          Lead Qualification Pipeline
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between border-b border-slate-200 bg-white px-4 md:hidden">
          <Link href="/" className="text-lg font-bold text-slate-900">
            roister
          </Link>
          <div className="flex items-center gap-3 text-sm">
            <Link
              href="/"
              className={isCampaigns ? "font-medium text-blue-600" : "text-slate-600"}
            >
              Campaigns
            </Link>
            <Link
              href="/settings"
              className={isSettings ? "font-medium text-blue-600" : "text-slate-600"}
            >
              Settings
            </Link>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-7 sm:px-8">{children}</main>
      </div>
    </div>
  );
}
