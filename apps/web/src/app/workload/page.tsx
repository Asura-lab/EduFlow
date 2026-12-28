"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, getAccessToken } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

interface WeeklySeries {
  period_start: string;
  capacity_hours: number;
  active_pct: number | null;
  reserved_pct: number | null;
  projected_pct: number | null;
  status: string;
}
interface Snapshot {
  membership_id: string;
  peak_week_start: string | null;
  peak_week_projected_pct: number | null;
  band: string;
  weekly_series: WeeklySeries[];
}

const BAND_VARIANT: Record<string, "secondary" | "default" | "outline" | "destructive"> = {
  UNDERLOADED: "secondary",
  AVAILABLE: "outline",
  OPTIMAL: "default",
  WARNING: "outline",
  OVERLOADED: "destructive",
  NO_CAPACITY: "secondary",
};

function pct(v: number | null): string {
  return v === null ? "—" : `${v.toFixed(1)}%`;
}

export default function MyWorkloadPage() {
  const router = useRouter();
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!getAccessToken()) {
      router.push("/login");
      return;
    }
    api<Snapshot>("/workload/me")
      .then(setSnap)
      .catch((err) => setError(err instanceof Error ? err.message : "Ачааллахад алдаа гарлаа"));
  }, [router]);

  return (
    <main className="min-h-screen bg-background">
      <header className="flex items-center justify-between border-b px-6 py-4">
        <h1 className="text-xl font-bold tracking-tight">EduFlow · Миний ачаалал</h1>
        <Button variant="ghost" size="sm" onClick={() => router.push("/dashboard")}>
          Самбар руу
        </Button>
      </header>
      <div className="mx-auto max-w-3xl space-y-4 p-6">
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!snap && !error && <p className="text-sm text-muted-foreground">Ачааллаж байна...</p>}
        {snap && (
          <>
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  Оргодолын долоо хоног
                </CardTitle>
                <Badge variant={BAND_VARIANT[snap.band] ?? "secondary"}>{snap.band}</Badge>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold tracking-tight">
                  {snap.peak_week_start ?? "—"} · {pct(snap.peak_week_projected_pct)}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Долоо хоног</TableHead>
                      <TableHead>Нөөц (ц)</TableHead>
                      <TableHead>Идэвхтэй</TableHead>
                      <TableHead>Хүлээгдэж</TableHead>
                      <TableHead>Нийт</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {snap.weekly_series.map((w) => (
                      <TableRow key={w.period_start}>
                        <TableCell className="font-medium">{w.period_start}</TableCell>
                        <TableCell>{w.capacity_hours}</TableCell>
                        <TableCell>{pct(w.active_pct)}</TableCell>
                        <TableCell>{pct(w.reserved_pct)}</TableCell>
                        <TableCell className={(w.projected_pct ?? 0) >= 100 ? "font-semibold text-destructive" : "font-semibold"}>
                          {pct(w.projected_pct)}
                        </TableCell>
                      </TableRow>
                    ))}
                    {snap.weekly_series.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center text-muted-foreground">
                          Бүртгэлтэй ачаалал байхгүй.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </main>
  );
}
