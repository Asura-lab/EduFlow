"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, getAccessToken } from "@/lib/api";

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

const BAND_STYLE: Record<string, string> = {
  UNDERLOADED: "bg-blue-100 text-blue-800",
  AVAILABLE: "bg-emerald-100 text-emerald-800",
  OPTIMAL: "bg-green-100 text-green-800",
  WARNING: "bg-amber-100 text-amber-800",
  OVERLOADED: "bg-red-100 text-red-800",
  NO_CAPACITY: "bg-slate-200 text-slate-700",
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
    <main className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900">EduFlow · Миний ачаалал</h1>
        <button onClick={() => router.push("/dashboard")} className="text-sm text-slate-600 hover:text-slate-900">
          Самбар руу
        </button>
      </header>
      <div className="p-6 max-w-3xl mx-auto">
        {error && <p className="text-red-600 text-sm mb-3">{error}</p>}
        {!snap && !error && <p className="text-sm text-slate-500">Ачааллаж байна...</p>}
        {snap && (
          <>
            <div className="bg-white rounded border border-slate-200 p-4 mb-4 flex items-center justify-between">
              <div>
                <div className="text-sm text-slate-600">Оргодолын долоо хоног</div>
                <div className="text-2xl font-bold text-slate-900">
                  {snap.peak_week_start ?? "—"} · {pct(snap.peak_week_projected_pct)}
                </div>
              </div>
              <span className={`px-3 py-1 rounded-full text-sm font-medium ${BAND_STYLE[snap.band] ?? ""}`}>
                {snap.band}
              </span>
            </div>
            <table className="w-full bg-white rounded border border-slate-200 text-sm">
              <thead>
                <tr className="text-left text-slate-600 border-b border-slate-200">
                  <th className="px-3 py-2">Долоо хоног</th>
                  <th className="px-3 py-2">Нөөц (ц)</th>
                  <th className="px-3 py-2">Идэвхтэй</th>
                  <th className="px-3 py-2">Хүлээгдэж</th>
                  <th className="px-3 py-2">Нийт</th>
                </tr>
              </thead>
              <tbody>
                {snap.weekly_series.map((w) => (
                  <tr key={w.period_start} className="border-b border-slate-100">
                    <td className="px-3 py-2 font-medium text-slate-900">{w.period_start}</td>
                    <td className="px-3 py-2">{w.capacity_hours}</td>
                    <td className="px-3 py-2">{pct(w.active_pct)}</td>
                    <td className="px-3 py-2">{pct(w.reserved_pct)}</td>
                    <td className={`px-3 py-2 font-semibold ${(w.projected_pct ?? 0) >= 100 ? "text-red-600" : "text-slate-900"}`}>
                      {pct(w.projected_pct)}
                    </td>
                  </tr>
                ))}
                {snap.weekly_series.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-4 text-slate-500 text-center">
                      Бүртгэлтэй ачаалал байхгүй.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </>
        )}
      </div>
    </main>
  );
}
