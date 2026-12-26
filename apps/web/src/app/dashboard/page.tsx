"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, getAccessToken } from "@/lib/api";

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
    <main className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900">EduFlow · Самбар</h1>
        <button
          onClick={() => router.push("/login")}
          className="text-sm text-slate-600 hover:text-slate-900"
        >
          Гарах
        </button>
      </header>
      <div className="p-6">
        <div className="flex gap-3 mb-6">
          <a href="/tasks/new" className="bg-blue-600 text-white rounded px-4 py-2 text-sm font-medium hover:bg-blue-700">
            + Даалгавар өгөх
          </a>
          <a href="/approvals" className="bg-white border border-slate-300 rounded px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
            Батлах хүсэлтүүд
          </a>
          <a href="/workload" className="bg-white border border-slate-300 rounded px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
            Миний ачаалал
          </a>
        </div>
        <h2 className="text-lg font-semibold text-slate-800 mb-3">Байгууллагын бүтэц</h2>
        {error && <p className="text-red-600 text-sm">{error}</p>}
        <ul className="space-y-2">
          {units.map((u) => (
            <li key={u.id} className="bg-white rounded border border-slate-200 px-4 py-3" style={{ marginLeft: u.parent_id ? 24 : 0 }}>
              <span className="font-medium text-slate-900">{u.name}</span>
              <span className="ml-2 text-xs text-slate-500">{u.type_name}</span>
              {u.head_name && <span className="ml-2 text-sm text-slate-600">· {u.head_name}</span>}
            </li>
          ))}
          {units.length === 0 && !error && <p className="text-sm text-slate-500">Бүтэц хоосон байна.</p>}
        </ul>
      </div>
    </main>
  );
}
