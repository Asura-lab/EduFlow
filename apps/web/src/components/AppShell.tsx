"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Building2,
  ClipboardCheck,
  Gauge,
  LayoutDashboard,
  LogOut,
  Plus,
  Settings,
  ShieldCheck,
} from "lucide-react";
import { api, getAccessToken, setAccessToken } from "@/lib/api";
import ThemeToggle from "@/components/ThemeToggle";
import { cn } from "@/lib/utils";

interface Me {
  membership: { display_name: string } | null;
  permissions: string[];
}

const NAV = [
  { href: "/dashboard", label: "Самбар", icon: LayoutDashboard, perm: "" },
  { href: "/approvals", label: "Батлах", icon: ClipboardCheck, perm: "approval:read_inbox" },
  { href: "/workload", label: "Миний ачаалал", icon: Gauge, perm: "workload:read_self" },
  { href: "/settings", label: "Тохиргоо", icon: Settings, perm: "" },
] as const;

const ADMIN_NAV = [
  { href: "/admin", label: "Админ", icon: ShieldCheck, perm: "admin:users" },
  // Structure tree is an admin surface: staff see their own assignments, not the org tree.
  { href: "/admin/org", label: "Бүтэц", icon: Building2, perm: "admin:users" },
] as const;

export default function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [me, setMe] = useState<Me | null>(null);
  const isAuthPage = pathname === "/login" || pathname === "/invite" || pathname === "/change-password";

  useEffect(() => {
    // Login/invite pages never redirect: the invite link carries the token, and
    // change-password requires the fresh session from the temp-password login.
    if (isAuthPage) return;
    if (!getAccessToken()) {
      router.push("/login");
      return;
    }
    api<Me>("/auth/me")
      .then(setMe)
      .catch(() => {});
  }, [router, pathname, isAuthPage]);

  const perms = new Set(me?.permissions ?? []);
  // No nav until /auth/me resolves: showing all links before permissions arrive
  // lets a staff member click into admin surfaces and eat an API 403.
  const can = (p: string) => me !== null && (p === "" || perms.has(p));
  const displayName = me?.membership?.display_name ?? "";

  // Auth pages render bare: no sidebar, no nav.
  if (isAuthPage) return <>{children}</>;

  return (
    <div className="flex min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-sidebar-border bg-sidebar md:flex">
        <div className="flex h-14 items-center gap-2.5 border-b border-sidebar-border px-5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="" className="h-7 w-7 object-contain" />
          <span className="text-base font-semibold tracking-tight">EduFlow</span>
          <span className="ml-auto text-xs text-muted-foreground">ШМТК</span>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-4">
          {NAV.filter((n) => can(n.perm)).map((n) => {
            const active = pathname.startsWith(n.href);
            return (
              <Link
                key={n.href}
                href={n.href}
                className={cn(
                  "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  active
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-muted-foreground hover:bg-sidebar-accent/50 hover:text-foreground",
                )}
              >
                <n.icon className="h-4 w-4" />
                {n.label}
              </Link>
            );
          })}
          {can("admin:users") && (
            <>
              <p className="px-3 pb-1 pt-4 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Удирдлага
              </p>
              {ADMIN_NAV.filter((n) => can(n.perm)).map((n) => {
                const active = n.href === "/admin" ? pathname === "/admin" : pathname === n.href || pathname.startsWith(n.href + "/");
                return (
                  <Link
                    key={n.href}
                    href={n.href}
                    className={cn(
                      "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                      active
                        ? "bg-sidebar-accent text-sidebar-accent-foreground"
                        : "text-muted-foreground hover:bg-sidebar-accent/50 hover:text-foreground",
                    )}
                  >
                    <n.icon className="h-4 w-4" />
                    {n.label}
                  </Link>
                );
              })}
            </>
          )}
        </nav>
        <div className="border-t border-sidebar-border p-3">
          {can("task:create") && (
            <Link
              href="/tasks/new"
              className="mb-2 flex items-center justify-center gap-2 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              <Plus className="h-4 w-4" />
              Даалгавар өгөх
            </Link>
          )}
          <div className="flex items-center gap-2.5 rounded-md px-2 py-1.5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground">
              {displayName.slice(0, 1) || "?"}
            </span>
            <span className="min-w-0 flex-1 truncate text-sm">{displayName || "…"}</span>
            <ThemeToggle />
            <button
              type="button"
              aria-label="Гарах"
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={async () => {
                try {
                  await api("/auth/logout", { method: "POST" });
                } catch {}
                setAccessToken(null);
                router.push("/login");
              }}
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col md:pl-60">
        {/* Mobile top bar */}
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b bg-background/95 px-4 backdrop-blur md:hidden">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="" className="h-7 w-7 object-contain" />
          <span className="text-base font-semibold">EduFlow</span>
          <div className="ml-auto flex items-center gap-1">
            {NAV.filter((n) => can(n.perm)).map((n) => (
              <Link
                key={n.href}
                href={n.href}
                aria-label={n.label}
                className={cn(
                  "rounded-md p-2",
                  pathname.startsWith(n.href) ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-muted-foreground",
                )}
              >
                <n.icon className="h-4 w-4" />
              </Link>
            ))}
            <ThemeToggle />
          </div>
        </header>
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
