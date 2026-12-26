"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, getAccessToken, ApiError } from "@/lib/api";

interface InboxRow {
  step_id: string;
  approval_request_id: string;
  step_order: number;
  sla_due_at: string | null;
  request_status: string;
  subject_kind: string;
  task_id: string | null;
  task_code: string | null;
  title: string | null;
  task_priority: string | null;
  assignment_kind: string | null;
  due_at: string | null;
  estimated_hours: number | null;
  approver_name: string;
  original_approver_name: string | null;
  requester_name: string;
}

const PRIORITY_STYLE: Record<string, string> = {
  LOW: "bg-slate-100 text-slate-700",
  MEDIUM: "bg-blue-100 text-blue-800",
  HIGH: "bg-amber-100 text-amber-800",
  CRITICAL: "bg-red-100 text-red-800",
};

export default function ApprovalsPage() {
  const router = useRouter();
  const [rows, setRows] = useState<InboxRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!getAccessToken()) {
      router.push("/login");
      return;
    }
    api<{ data: InboxRow[] } | InboxRow[]>("/approvals/inbox")
      .then((d) => setRows(Array.isArray(d) ? d : d.data))
      .catch((err) => setError(err instanceof Error ? err.message : "Ачааллахад алдаа гарлаа"));
  }, [router]);

  async function decide(row: InboxRow, action_type: string) {
    setError(null);
    setNotice(null);
    setBusy(row.step_id);
    try {
      await api(`/approvals/steps/${row.step_id}/actions`, {
        method: "POST",
        body: { action_type, version: 1, reason: reason[row.step_id] || undefined },
      });
      setRows((prev) => prev.filter((r) => r.step_id !== row.step_id));
      setNotice(`${row.task_code ?? row.subject_kind}: ${action_type} амжилттай.`);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "OVERLOAD_REASON_REQUIRED") {
          setError(`Хэт ачаалалтай тул 15-аас дээш тэмдэгттэй шалтгаан бичнэ үү. ${JSON.stringify(err.details ?? {})}`);
        } else if (err.code === "VERSION_CONFLICT") {
          setError("Хуучирсан хувилбар. Дахин ачааллаад оролдоно уу.");
        } else {
          setError(err.message);
        }
      } else {
        setError(err instanceof Error ? err.message : "Шийдвэр өгөхөд алдаа");
      }
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900">EduFlow · Батлах хүсэлтүүд</h1>
        <button onClick={() => router.push("/dashboard")} className="text-sm text-slate-600 hover:text-slate-900">
          Самбар руу
        </button>
      </header>
      <div className="p-6 max-w-4xl mx-auto">
        {error && <p className="text-red-600 text-sm mb-3">{error}</p>}
        {notice && <p className="text-green-700 text-sm mb-3">{notice}</p>}
        {rows.length === 0 && !error && <p className="text-sm text-slate-500">Хүлээгдэж буй хүсэлт байхгүй.</p>}
        <ul className="space-y-3">
          {rows.map((row) => {
            const isDirective = row.assignment_kind === "DIRECTIVE";
            return (
              <li key={row.step_id} className="bg-white rounded border border-slate-200 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-slate-900">{row.title ?? row.subject_kind}</span>
                      {row.task_code && <span className="text-xs text-slate-500">{row.task_code}</span>}
                      {row.task_priority && (
                        <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${PRIORITY_STYLE[row.task_priority] ?? ""}`}>
                          {row.task_priority}
                        </span>
                      )}
                      {isDirective ? (
                        <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-fuchsia-100 text-fuchsia-800">
                          ТУШААЛ
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-sky-100 text-sky-800">
                          ХҮСЭЛТ
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-slate-600 mt-1">
                      Өгсөн: {row.requester_name}
                      {row.due_at && ` · Дуусах: ${new Date(row.due_at).toLocaleDateString("mn-MN")}`}
                      {row.estimated_hours != null && ` · ${row.estimated_hours} ц`}
                      {row.original_approver_name && ` · (орлон: ${row.approver_name})`}
                    </p>
                  </div>
                  {row.sla_due_at && (
                    <span className="text-xs text-slate-500 whitespace-nowrap">
                      SLA: {new Date(row.sla_due_at).toLocaleString("mn-MN")}
                    </span>
                  )}
                </div>
                <div className="mt-3 flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={reason[row.step_id] ?? ""}
                    onChange={(e) => setReason((prev) => ({ ...prev, [row.step_id]: e.target.value }))}
                    placeholder="Тайлбар / шалтгаан (хэт ачаалалтай үед заавал)"
                    className="flex-1 border border-slate-300 rounded px-3 py-1.5 text-sm"
                  />
                  <div className="flex gap-2">
                    <button
                      disabled={busy === row.step_id}
                      onClick={() => decide(row, isDirective ? "ACKNOWLEDGE_DISPATCH" : "APPROVE")}
                      className="bg-green-600 text-white rounded px-3 py-1.5 text-sm font-medium hover:bg-green-700 disabled:opacity-50"
                    >
                      {isDirective ? "Хүлээн авах" : "Зөвшөөрөх"}
                    </button>
                    {!isDirective && (
                      <button
                        disabled={busy === row.step_id}
                        onClick={() => decide(row, "REJECT")}
                        className="bg-red-600 text-white rounded px-3 py-1.5 text-sm font-medium hover:bg-red-700 disabled:opacity-50"
                      >
                        Татгалзах
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </main>
  );
}
