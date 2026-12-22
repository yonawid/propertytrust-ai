"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Upload,
  Building2,
  ClipboardCheck,
  History,
  ShieldCheck,
  Menu,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { WorkspaceSummaryCounts } from "@/types/property";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badgeKey?: "pendingReviews";
}

const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/imports", label: "Imports", icon: Upload },
  { href: "/properties", label: "Properties", icon: Building2 },
  {
    href: "/review",
    label: "Review Queue",
    icon: ClipboardCheck,
    badgeKey: "pendingReviews",
  },
  { href: "/audit", label: "Audit Log", icon: History },
];

interface AppShellProps {
  initialCounts: WorkspaceSummaryCounts;
  children: React.ReactNode;
}

export function AppShell({ initialCounts, children }: AppShellProps) {
  const pathname = usePathname();
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [bootstrappedCounts, setBootstrappedCounts] =
    React.useState<WorkspaceSummaryCounts | null>(null);

  const counts = bootstrappedCounts ?? initialCounts;

  const refreshSummary = React.useCallback(() => {
    fetch("/api/workspace", { method: "GET", credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.summary) {
          setBootstrappedCounts(data.summary);
        }
      })
      .catch(() => {
        // Non-blocking on shell sync
      });
  }, []);

  // Ensure an isolated anonymous workspace cookie exists on first visit
  React.useEffect(() => {
    if (!initialCounts.workspaceId) {
      refreshSummary();
    }
  }, [initialCounts.workspaceId, refreshSummary]);

  // Listen for cross-page mutations (imports, review resolutions, resets)
  React.useEffect(() => {
    const handler = () => refreshSummary();
    window.addEventListener("propertytrust:refresh", handler);
    return () => window.removeEventListener("propertytrust:refresh", handler);
  }, [refreshSummary]);

  const shortWorkspace = counts.workspaceId
    ? counts.workspaceId.slice(0, 8)
    : "initializing…";

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 lg:flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-60 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 bg-white">
        <div className="flex h-14 items-center gap-2.5 border-b border-slate-200 px-5">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-slate-900 text-white">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold tracking-tight text-slate-900">
              PropertyTrust AI
            </div>
            <div className="text-[11px] text-slate-500">
              Data Quality Platform
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Primary">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);
            const badgeValue =
              item.badgeKey === "pendingReviews" ? counts.pendingReviews : 0;

            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center justify-between rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  isActive
                    ? "bg-slate-100 text-slate-900"
                    : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                )}
              >
                <span className="flex items-center gap-2.5">
                  <Icon
                    className={cn(
                      "h-4 w-4",
                      isActive ? "text-slate-900" : "text-slate-400"
                    )}
                  />
                  {item.label}
                </span>
                {badgeValue > 0 && (
                  <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">
                    {badgeValue}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 px-4 py-3 text-xs text-slate-500">
          <div className="flex items-center justify-between">
            <span className="font-medium text-slate-700">Workspace</span>
            <span className="font-mono text-[11px] text-slate-500">
              {shortWorkspace}
            </span>
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-emerald-700">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            PostgreSQL persisted
          </div>
        </div>
      </aside>

      {/* Mobile Top Bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-slate-200 bg-white px-4 lg:hidden">
        <Link href="/" className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-slate-900 text-white">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <span className="text-sm font-semibold tracking-tight text-slate-900">
            PropertyTrust AI
          </span>
        </Link>

        <button
          type="button"
          onClick={() => setMobileMenuOpen((open) => !open)}
          aria-label="Toggle navigation"
          className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50"
        >
          {mobileMenuOpen ? (
            <X className="h-4 w-4" />
          ) : (
            <Menu className="h-4 w-4" />
          )}
        </button>
      </header>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="border-b border-slate-200 bg-white px-4 py-3 lg:hidden">
          <nav className="space-y-1" aria-label="Mobile navigation">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive =
                item.href === "/"
                  ? pathname === "/"
                  : pathname.startsWith(item.href);
              const badgeValue =
                item.badgeKey === "pendingReviews" ? counts.pendingReviews : 0;

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className={cn(
                    "flex items-center justify-between rounded-md px-3 py-2 text-sm font-medium",
                    isActive
                      ? "bg-slate-100 text-slate-900"
                      : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                  )}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </span>
                  {badgeValue > 0 && (
                    <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">
                      {badgeValue}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
          <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[11px] text-slate-500">
            <span>Workspace: {shortWorkspace}</span>
            <span className="text-emerald-700">PostgreSQL persisted</span>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="min-w-0 flex-1 lg:pl-60">
        <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
