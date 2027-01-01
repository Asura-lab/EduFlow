"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, getAccessToken } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface OrgUnit {
  id: string;
  parent_id: string | null;
  name: string;
  head_name: string | null;
  is_active: boolean;
}
interface InviteRow {
  id: string;
  email: string;
  display_name: string;
  expires_at: string;
}

export default function AdminPage() {
  const router = useRouter();
  const [units, setUnits] = useState<OrgUnit[]>([]);
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!getAccessToken()) {
      router.push("/login");
      return;
    }
    // Admin surface: check permission before the API calls so non-admins get
    // sent home instead of eating three 403s.
    api<{ permissions: string[] }>("/auth/me")
      .then((me) => {
        if (!me.permissions.includes("admin:users")) {
          router.push("/dashboard");
          return;
        }
        return Promise.all([api<OrgUnit[]>("/org/tree"), api<InviteRow[]>("/admin/invites")]).then(([tree, inv]) => {
          setUnits(tree);
          setInvites(inv);
        });
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Ачааллахад алдаа"));
  }, [router]);

  const headless = units.filter((u) => !u.head_name);
  const pending = invites.length;

  return (
    <main className="min-h-screen">
      <div className="mx-auto max-w-5xl space-y-6 p-6 lg:p-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Админ самбар</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Байгууллагын бүтэц, хэрэглэгч, урилга.
          </p>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <div className="grid grid-cols-3 gap-4">
          {[
            { value: headless.length, label: "Эзэнгүй нэгж" },
            { value: units.length, label: "Нийт нэгж" },
            { value: pending, label: "Хүлээгдэж буй урилга" },
          ].map((c) => (
            <Card key={c.label} className="cursor-pointer hover:border-primary/50" onClick={() => router.push("/admin/org")}>
              <CardHeader className="pb-2">
                <CardTitle className="text-3xl tabular-nums">{c.value}</CardTitle>
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground">{c.label}</CardContent>
            </Card>
          ))}
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Эзэнгүй нэгжүүд</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2">
              {headless.map((u) => (
                <li key={u.id} className="rounded-md border px-4 py-3">
                  {u.name}
                </li>
              ))}
              {headless.length === 0 && (
                <li className="text-sm text-muted-foreground">Бүх нэгж эзэнтэй.</li>
              )}
            </ul>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
