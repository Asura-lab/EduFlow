"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { api, getAccessToken } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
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

interface OrgTask {
  id: string;
  task_code: string | null;
  title: string;
  status: string;
  due_at: string | null;
  requester_membership_id: string | null;
}

// Admin home: org-wide stats and the org's task list. Regular employees
// never see this; DashboardPage switches on admin:users.
const ORG_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Ноорог",
  PENDING_APPROVAL: "Батлалд хүлээж байна",
  APPROVED: "Зөвшөөрөгдсөн",
  IN_PROGRESS: "Хийгдэж байна",
  BLOCKED: "Хаагдсан",
  IN_REVIEW: "Шалгагдаж байна",
  CHANGES_REQUESTED: "Өөрчлөлт хүсэгдсэн",
  COMPLETED: "Дууссан",
  CANCELLED: "Цуцлагдсан",
};

function AdminDashboard() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [tasks, setTasks] = useState<OrgTask[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      api<AdminUser[]>("/admin/users"),
      api<OrgTask[]>("/tasks?scope=org"),
    ])
      .then(([u, t]) => {
        setUsers(u);
        setTasks(t);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Ачааллахад алдаа гарлаа"));
  }, []);

  const activeUsers = users.filter((u) => u.status === "ACTIVE").length;
  const pendingInvites = users.filter((u) => u.status === "INVITED").length;
  const openTasks = tasks.filter((t) => !["COMPLETED", "CANCELLED"].includes(t.status)).length;

  const stats = [
    { label: "Идэвхтэй хэрэглэгч", value: activeUsers },
    { label: "Урилга хүлээж байгаа", value: pendingInvites },
    { label: "Нээлттэй даалгавар", value: openTasks },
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

      <Card className="min-w-0">
        <CardHeader>
          <CardTitle className="text-base">Бүх даалгавар</CardTitle>
        </CardHeader>
        <CardContent>
          {tasks.length === 0 ? (
            <p className="text-sm text-muted-foreground">Даалгавар алга байна.</p>
          ) : (
            <ul className="space-y-2">
              {tasks.slice(0, 20).map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {t.task_code ?? t.id.slice(0, 8)} · {t.title}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {t.due_at
                        ? `Дуусах: ${new Date(t.due_at).toLocaleDateString("mn-MN")}`
                        : "Хугацаагүй"}
                      {t.requester_membership_id ? "" : ""}
                    </p>
                  </div>
                  <Badge variant={ORG_STATUS_LABEL[t.status] ? "secondary" : "outline"}>
                    {ORG_STATUS_LABEL[t.status] ?? t.status}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// Employee home: own assignment timeline (Gantt-style bars over due dates).
// Org structure is admin-only; staff see their own work, not the tree.
function EmployeeHome() {
  const [tasks, setTasks] = useState<MyTask[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<MyTask[]>("/tasks?scope=assigned_to_me")
      .then(setTasks)
      .catch((err) => setError(err instanceof Error ? err.message : "Ачааллахад алдаа гарлаа"));
  }, []);

  const STATUS_LABEL: Record<string, string> = {
    DRAFT: "Ноорог", PENDING_APPROVAL: "Батлалд хүлээж байна", APPROVED: "Зөвшөөрөгдсөн",
    REJECTED: "Татгалзсан", CANCELLED: "Цуцлагдсан", IN_PROGRESS: "Хийгдэж байна",
    BLOCKED: "Хаагдсан", IN_REVIEW: "Шалгагдаж байна",
    CHANGES_REQUESTED: "Өөрчлөлт хүсэгдсэн", COMPLETED: "Дууссан",
  };

  // Timeline window: from two weeks before this week to the furthest due date
  // (min 6 weeks), so past overdue work and next month plan both show.
  const now = new Date();
  const weekStart = new Date(now);
  weekStart.setDate(now.getDate() - ((now.getDay() + 6) % 7) - 14); // Monday, 2 weeks back
  weekStart.setHours(0, 0, 0, 0);
  const maxDue = tasks.reduce((m, t) => Math.max(m, new Date(t.due_at).getTime()), 0);
  const end = Math.max(weekStart.getTime() + 42 * 86400000, maxDue + 3 * 86400000);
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
            <div className="relative ml-40 h-5 border-b border-border text-xs text-muted-foreground">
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
              const overdue = due.getTime() < now.getTime() && t.status !== "COMPLETED";
              const offsetPct = ((start.getTime() - weekStart.getTime()) / 86400000 / totalDays) * 100;
              const widthPct = Math.max(3, ((due.getTime() - start.getTime()) / 86400000 / totalDays) * 100);
              return (
                <div key={t.id} className="flex items-center gap-2">
                  <span className="w-28 shrink-0 truncate text-sm sm:w-40" title={t.title}>{t.title}</span>
                  <div className="relative h-7 min-w-0 flex-1 rounded bg-muted/50">
                    <div
                      className={cn(
                        "absolute top-1 flex h-5 items-center rounded px-2 text-xs font-medium text-primary-foreground",
                        overdue ? "bg-destructive" : "bg-primary",
                      )}
                      style={{ left: `min(${offsetPct}%, calc(100% - 4.75rem))`, width: `max(${widthPct}%, 4.75rem)` }}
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
