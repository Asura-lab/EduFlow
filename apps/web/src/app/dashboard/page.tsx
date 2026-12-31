"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { api, getAccessToken } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface MyTask {
  id: string;
  title: string;
  status: string;
  due_at: string;
  priority: string;
}

interface AdminUser {
  id: string;
  display_name: string;
  email: string;
  status: string;
  roles: string[];
  last_login_at: string | null;
}

interface AuditRow {
  id: string;
  action: string;
  entity_type: string;
  actor_role: string | null;
  reason: string | null;
  created_at: string;
}

interface HeatmapCell {
  membership_id: string;
  display_name: string;
  period_start: string;
  active_pct: string | null;
  band: string;
}

// Admin home: org-wide stats, workload heatmap, recent audit log. Regular
// employees never see this — DashboardPage switches on admin:users.
function AdminDashboard() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [heat, setHeat] = useState<HeatmapCell[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      api<AdminUser[]>("/admin/users"),
      api<AuditRow[]>("/admin/audit-logs"),
      api<HeatmapCell[]>("/workload/heatmap?weeks=4"),
    ])
      .then(([u, a, h]) => {
        setUsers(u);
        setAudit(a);
        setHeat(h);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Ачааллахад алдаа гарлаа"));
  }, []);

  const activeUsers = users.filter((u) => u.status === "ACTIVE").length;
  const pendingInvites = users.filter((u) => u.status === "INVITED").length;
  // latest week band counts
  const latestWeek = heat[0]?.period_start ?? null;
  const weekRows = heat.filter((h) => h.period_start === latestWeek);
  const overloaded = weekRows.filter((h) => h.band === "OVERLOADED" || h.band === "NO_CAPACITY").length;

  const stats = [
    { label: "Идэвхтэй хэрэглэгч", value: activeUsers },
    { label: "Урилга хүлээж байгаа", value: pendingInvites },
    { label: "Хэт ачаалалтай (энэ долоо хоног)", value: overloaded },
  ];

  return (
    <div className="space-y-6">
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="grid gap-4 sm:grid-cols-3">
        {stats.map((s) => (
          <Card key={s.label}>
            <CardContent className="pt-6">
              <p className="text-sm text-muted-foreground">{s.label}</p>
              <p className="mt-1 text-3xl font-semibold tabular-nums">{s.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle className="text-base">Сүүлчийн үйлдэл (аудит)</CardTitle>
          </CardHeader>
          <CardContent>
            {audit.length === 0 ? (
              <p className="text-sm text-muted-foreground">Аудитын бичилт алга байна.</p>
            ) : (
              <ul className="space-y-2">
                {audit.slice(0, 8).map((a) => (
                  <li key={a.id} className="flex items-start justify-between gap-3 rounded-md border px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{a.action}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {a.entity_type}
                        {a.reason ? ` · ${a.reason}` : ""}
                      </p>
                    </div>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {new Date(a.created_at).toLocaleString("mn-MN", { dateStyle: "short", timeStyle: "short" })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader>
            <CardTitle className="text-base">Ачааллын хүснэгт (4 долоо хоног)</CardTitle>
          </CardHeader>
          <CardContent>
            {weekRows.length === 0 ? (
              <p className="text-sm text-muted-foreground">Ачааллын өгөгдөл алга байна.</p>
            ) : (
              <ul className="space-y-1.5">
                {weekRows.slice(0, 10).map((h) => (
                  <li key={h.membership_id} className="flex items-center justify-between gap-3 rounded-md border px-3 py-1.5">
                    <span className="truncate text-sm">{h.display_name}</span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {h.active_pct != null ? `${Number(h.active_pct).toFixed(0)}%` : h.band}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

// Employee home: own assignment timeline (Gantt-style bars over due dates).
// Org structure is admin-only — staff see their own work, not the tree.
function EmployeeHome() {
  const [tasks, setTasks] = useState<MyTask[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<MyTask[]>("/tasks?scope=assigned_to_me")
      .then(setTasks)
      .catch((err) => setError(err instanceof Error ? err.message : "Ачааллахад алдаа гарлаа"));
  }, []);

  const STATUS_LABEL: Record<string, string> = {
    APPROVED: "Зөвшөөрөгдсөн", IN_PROGRESS: "Хийгдэж байна", BLOCKED: "Хаагдсан",
    IN_REVIEW: "Шалгагдаж байна", CHANGES_REQUESTED: "Өөрчлөлт хүсэгдсэн", COMPLETED: "Дууссан",
  };

  // Timeline window: from start of this week to the furthest due date (min 4 weeks).
  const now = new Date();
  const weekStart = new Date(now);
  weekStart.setDate(now.getDate() - ((now.getDay() + 6) % 7)); // Monday
  weekStart.setHours(0, 0, 0, 0);
  const maxDue = tasks.reduce((m, t) => Math.max(m, new Date(t.due_at).getTime()), 0);
  const end = Math.max(weekStart.getTime() + 28 * 86400000, maxDue + 3 * 86400000);
  const totalDays = Math.max(1, Math.round((end - weekStart.getTime()) / 86400000));

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Миний даалгаврууд</CardTitle>
        <p className="mt-1 text-sm text-muted-foreground">Огноогоор эхлэх хугацаа, төлөв.</p>
      </CardHeader>
      <CardContent>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!error && tasks.length === 0 && (
          <p className="text-sm text-muted-foreground">Одоогоор өгөгдсөн даалгавар алга байна.</p>
        )}
        {tasks.length > 0 && (
          <div className="space-y-2">
            {/* week scale */}
            <div className="relative ml-40 h-5 border-b border-border text-[10px] text-muted-foreground">
              {Array.from({ length: Math.ceil(totalDays / 7) }).map((_, i) => (
                <span
                  key={i}
                  className="absolute top-0 -translate-x-1/2"
                  style={{ left: `${((i * 7 + 3.5) / totalDays) * 100}%` }}
                >
                  {new Date(weekStart.getTime() + i * 7 * 86400000).toLocaleDateString("mn-MN", { month: "numeric", day: "numeric" })}
                </span>
              ))}
            </div>
            {tasks.map((t) => {
              const due = new Date(t.due_at);
              const start = new Date(Math.max(weekStart.getTime(), due.getTime() - 7 * 86400000));
              const offsetPct = ((start.getTime() - weekStart.getTime()) / 86400000 / totalDays) * 100;
              const widthPct = Math.max(3, ((due.getTime() - start.getTime()) / 86400000 / totalDays) * 100);
              const overdue = due.getTime() < now.getTime() && t.status !== "COMPLETED";
              return (
                <div key={t.id} className="flex items-center gap-2">
                  <span className="w-28 shrink-0 truncate text-sm sm:w-40" title={t.title}>{t.title}</span>
                  <div className="relative h-7 min-w-0 flex-1 rounded bg-muted/50">
                    <div
                      className={cn(
                        "absolute top-1 flex h-5 items-center rounded px-2 text-[11px] font-medium text-primary-foreground",
                        overdue ? "bg-destructive" : "bg-primary",
                      )}
                      style={{ left: `min(${offsetPct}%, calc(100% - 76px))`, width: `max(${widthPct}%, 76px)` }}
                    >
                      <span className="truncate">{STATUS_LABEL[t.status] ?? t.status}</span>
                    </div>
                  </div>
                  <span className={cn("w-20 shrink-0 text-right text-xs tabular-nums", overdue ? "text-destructive" : "text-muted-foreground")}>
                    {due.toLocaleDateString("mn-MN", { month: "numeric", day: "numeric" })}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function DashboardPage() {
  const router = useRouter();
  const [perms, setPerms] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!getAccessToken()) {
      router.push("/login");
      return;
    }
    type Me = { user: { full_name: string }; membership: { display_name: string }; permissions: string[] };
    api<Me>("/auth/me")
      .then((me) => {
        setPerms(new Set(me.permissions));
      })
      .catch(() => {});
  }, [router]);

  const isAdmin = perms.has("admin:users");

  // Admin sees the org-wide dashboard; the org chart lives in Бүтэц nav.
  // Staff see their own assignments, never the structure tree.
  if (isAdmin) {
    return (
      <main className="min-h-screen">
        <div className="space-y-6 p-6 lg:p-8">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">Самбар</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                Байгууллага, хэрэглэгч, ачааллын нэгтгэл.
              </p>
            </div>
            {perms.has("task:create") && (
              <Button asChild>
                <a href="/tasks/new">
                  <Plus />
                  Даалгавар өгөх
                </a>
              </Button>
            )}
          </div>
          <AdminDashboard />
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen">
      <div className="space-y-6 p-6 lg:p-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Самбар</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Миний даалгаврууд, хугацаа, төлөв.
            </p>
          </div>
          {perms.has("task:create") && (
            <Button asChild>
              <a href="/tasks/new">
                <Plus />
                Даалгавар өгөх
              </a>
            </Button>
          )}
        </div>

        <EmployeeHome />
      </div>
    </main>
  );
}
