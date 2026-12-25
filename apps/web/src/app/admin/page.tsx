"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, getAccessToken } from "@/lib/api";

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
    Promise.all([api<OrgUnit[]>("/org/tree"), api<InviteRow[]>("/admin/invites")])
      .then(([tree, inv]) => { setUnits(tree); setInvites(inv); })
      .catch((err) => setError(err instanceof Error ? err.message : "Ачааллахад алдаа"));
  }, [router]);

  const headless = units.filter((u) => !u.head_name);
  const pending = invites.length;

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900">EduFlow · Админ самбар</h1>
        <button onClick={() => router.push("/dashboard")} className="text-sm text-slate-600 hover:text-slate-900">
          Самбар руу
        </button>
      </header>
      <div className="p-6">
        {error && <p className="text-red-600 text-sm mb-3">{error}</p>}
        <div className="grid grid-cols-3 gap-4 mb-6">
          <button
            onClick={() => router.push("/admin/org")}
            className="bg-white rounded border border-slate-200 p-4 text-left hover:border-blue-400"
          >
            <div className="text-3xl font-bold text-slate-900">{headless.length}</div>
            <div className="text-sm text-slate-600">Эзэнгүй нэгж</div>
          </button>
          <button
            onClick={() => router.push("/admin/org")}
            className="bg-white rounded border border-slate-200 p-4 text-left hover:border-blue-400"
          >
            <div className="text-3xl font-bold text-slate-900">{units.length}</div>
            <div className="text-sm text-slate-600">Нийт нэгж</div>
          </button>
          <button
            onClick={() => router.push("/admin/org")}
            className="bg-white rounded border border-slate-200 p-4 text-left hover:border-blue-400"
          >
            <div className="text-3xl font-bold text-slate-900">{pending}</div>
            <div className="text-sm text-slate-600">Хүлээгдэж буй урилга</div>
          </button>
        </div>

        <h2 className="text-lg font-semibold text-slate-800 mb-3">Эзэнгүй нэгжүүд</h2>
        <ul className="space-y-2">
          {headless.map((u) => (
            <li key={u.id} className="bg-white rounded border border-slate-200 px-4 py-3 text-slate-900">
              {u.name}
            </li>
          ))}
          {headless.length === 0 && <p className="text-sm text-slate-500">Бүх нэгж эзэнтэй.</p>}
        </ul>
      </div>
    </main>
  );
}
