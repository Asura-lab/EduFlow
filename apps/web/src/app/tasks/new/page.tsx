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
interface MemberOption {
  id: string;
  display_name: string;
  email: string;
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

export default function NewTaskPage() {
  const router = useRouter();
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [title, setTitle] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [hours, setHours] = useState("");
  const [priority, setPriority] = useState("MEDIUM");
  const [targetId, setTargetId] = useState("");
  const [preview, setPreview] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    if (!getAccessToken()) {
      router.push("/login");
      return;
    }
    api<MemberOption[]>("/admin/users")
      .then(setMembers)
      .catch((err) => setError(err instanceof Error ? err.message : "Ачааллахад алдаа гарлаа"));
  }, [router]);

  async function loadPreview() {
    setError(null);
    setPreview(null);
    if (!targetId || !hours || !dueAt) return;
    try {
      const snap = await api<Snapshot>("/workload/preview", {
        method: "POST",
        body: { membership_id: targetId, hours: Number(hours), due_at: new Date(dueAt).toISOString(), priority },
      });
      setPreview(snap);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Preview алдаа");
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const task = await api<{ id: string; task_code: string }>("/tasks", {
        method: "POST",
        body: {
          mode: "SUBMIT",
          title,
          due_at: new Date(dueAt).toISOString(),
          estimated_hours: Number(hours),
          priority,
          assignment_kind: "REQUEST",
          targets: [{ target_type: "PERSON", membership_id: targetId, requested_hours: Number(hours) }],
        },
      });
      setDone(task.task_code);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Хадгалахад алдаа гарлаа");
    } finally {
      setSubmitting(false);
    }
  }

  const overloaded = (preview?.peak_week_projected_pct ?? 0) >= 100;

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900">EduFlow · Даалгавар өгөх</h1>
        <button onClick={() => router.push("/dashboard")} className="text-sm text-slate-600 hover:text-slate-900">
          Самбар руу
        </button>
      </header>
      <div className="p-6 max-w-2xl mx-auto">
        {error && <p className="text-red-600 text-sm mb-3">{error}</p>}
        {done && (
          <p className="text-green-700 text-sm mb-3">
            Даалгавар {done} батлах хүсэлт болгон илгээгдлээ.
          </p>
        )}
        <form onSubmit={onSubmit} className="bg-white rounded border border-slate-200 p-4 space-y-3">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Гарчиг</label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full border border-slate-300 rounded px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Хариуцагч</label>
            <select
              required
              value={targetId}
              onChange={(e) => setTargetId(e.target.value)}
              className="w-full border border-slate-300 rounded px-3 py-2 bg-white"
            >
              <option value="">— Сонгох —</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.display_name} ({m.email})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Дуусах</label>
              <input
                required
                type="datetime-local"
                value={dueAt}
                onChange={(e) => setDueAt(e.target.value)}
                className="w-full border border-slate-300 rounded px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Цаг</label>
              <input
                required
                type="number"
                min="0.5"
                step="0.5"
                value={hours}
                onChange={(e) => setHours(e.target.value)}
                className="w-full border border-slate-300 rounded px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Нөлөөлөл</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="w-full border border-slate-300 rounded px-3 py-2 bg-white"
              >
                <option value="LOW">LOW</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="HIGH">HIGH</option>
                <option value="CRITICAL">CRITICAL</option>
              </select>
            </div>
          </div>
          <button
            type="button"
            onClick={loadPreview}
            disabled={!targetId || !hours || !dueAt}
            className="w-full border border-slate-300 rounded py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Ачааллын урьдчилан харах
          </button>

          {preview && (
            <div className={`rounded border p-3 text-sm ${overloaded ? "border-red-300 bg-red-50" : "border-slate-200 bg-slate-50"}`}>
              <div className="flex items-center justify-between mb-2">
                <span className="font-medium text-slate-700">
                  Оргодол: {preview.peak_week_start} · {pct(preview.peak_week_projected_pct)}
                </span>
                <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${BAND_STYLE[preview.band] ?? ""}`}>
                  {preview.band}
                </span>
              </div>
              {overloaded && (
                <p className="text-red-700 text-xs mb-2">
                  Хэт ачаалалтай тул батлахдаа шалтгаан бичих шаардлагатай болно.
                </p>
              )}
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500">
                    <th className="py-1">Долоо хоног</th>
                    <th className="py-1">Идэвхтэй</th>
                    <th className="py-1">Хүлээгдэж</th>
                    <th className="py-1">Нийт</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.weekly_series.map((w) => (
                    <tr key={w.period_start}>
                      <td className="py-1">{w.period_start}</td>
                      <td className="py-1">{pct(w.active_pct)}</td>
                      <td className="py-1">{pct(w.reserved_pct)}</td>
                      <td className="py-1 font-semibold">{pct(w.projected_pct)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full bg-blue-600 text-white rounded py-2 font-medium hover:bg-blue-700 disabled:opacity-50"
          >
            {submitting ? "Илгээж байна..." : "Батлах хүсэлт илгээх"}
          </button>
        </form>
      </div>
    </main>
  );
}
