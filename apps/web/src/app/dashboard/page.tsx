"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, LogOut, Plus } from "lucide-react";
import { api, getAccessToken } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface OrgUnit {
  id: string;
  parent_id: string | null;
  name: string;
  type_name: string;
  head_name: string | null;
}

export default function DashboardPage() {
  const router = useRouter();
  const [units, setUnits] = useState<OrgUnit[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!getAccessToken()) {
      router.push("/login");
      return;
    }
    api<OrgUnit[]>("/org/tree")
      .then(setUnits)
      .catch((err) => {
        if (err instanceof Error && err.message.includes("Нэвтрээгүй")) router.push("/login");
        else setError(err instanceof Error ? err.message : "Ачааллахад алдаа гарлаа");
      });
  }, [router]);

  return (
    <main className="min-h-screen bg-background">
      <header className="flex items-center justify-between border-b px-6 py-4">
        <h1 className="text-xl font-bold tracking-tight">EduFlow · Самбар</h1>
        <Button variant="ghost" size="sm" onClick={() => router.push("/login")}>
          <LogOut />
          Гарах
        </Button>
      </header>
      <div className="mx-auto max-w-5xl space-y-6 p-6">
        <div className="flex flex-wrap gap-3">
          <Button asChild>
            <a href="/tasks/new">
              <Plus />
              Даалгавар өгөх
            </a>
          </Button>
          <Button asChild variant="outline">
            <a href="/approvals">Батлах хүсэлтүүд</a>
          </Button>
          <Button asChild variant="outline">
            <a href="/workload">Миний ачаалал</a>
          </Button>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Building2 className="h-5 w-5" />
              Байгууллагын бүтэц
            </CardTitle>
          </CardHeader>
          <CardContent>
            {error && <p className="mb-3 text-sm text-destructive">{error}</p>}
            <ul className="space-y-2">
              {units.map((u) => (
                <li
                  key={u.id}
                  className="flex items-center justify-between rounded-md border px-4 py-3"
                  style={{ marginLeft: u.parent_id ? 24 : 0 }}
                >
                  <span className="font-medium">{u.name}</span>
                  <span className="text-sm text-muted-foreground">
                    {u.type_name}
                    {u.head_name && ` · ${u.head_name}`}
                  </span>
                </li>
              ))}
              {units.length === 0 && !error && (
                <li className="text-sm text-muted-foreground">Бүтэц хоосон байна.</li>
              )}
            </ul>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
