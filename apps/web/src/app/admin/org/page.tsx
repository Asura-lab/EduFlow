"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, getAccessToken, ApiError } from "@/lib/api";

interface OrgUnit {
  id: string;
  parent_id: string | null;
  name: string;
  type_name: string;
  head_name: string | null;
}
interface UnitType {
  id: string;
  code: string;
  name: string;
}

export default function AdminOrgPage() {
  const router = useRouter();
  const [units, setUnits] = useState<OrgUnit[]>([]);
  const [unitTypes, setUnitTypes] = useState<UnitType[]>([]);
  const [version, setVersion] = useState<number>(1);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [newTypeId, setNewTypeId] = useState("");
  const [newParent, setNewParent] = useState<string>("");
  const [posUnit, setPosUnit] = useState("");
  const [posTitle, setPosTitle] = useState("");
  const [posMgr, setPosMgr] = useState(false);
  const [rlSub, setRlSub] = useState("");
  const [rlMgr, setRlMgr] = useState("");

  useEffect(() => {
    if (!getAccessToken()) {
      router.push("/login");
      return;
    }
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function reload() {
    try {
      const [tree, types] = await Promise.all([api<OrgUnit[]>("/org/tree"), api<UnitType[]>("/org/unit-types")]);
      setUnits(tree);
      setUnitTypes(types);
      if (types.length > 0 && types[0]) setNewTypeId((prev) => prev || types[0]!.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ачааллахад алдаа");
    }
  }

  async function createUnit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const res = await api<{ new_version?: number }>("/org/changes/apply", {
        method: "POST",
        body: {
          version,
          changes: [
            {
              client_id: "new-unit",
              operation: "create_unit",
              data: { name: newName, unit_type_id: newTypeId, parent_id: newParent || null, sort_order: units.length },
            },
          ],
        },
      });
      if (res.new_version) setVersion(res.new_version);
      setNotice("Нэгж үүсгэлээ.");
      setNewName("");
      await reload();
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : "Хадгалахад алдаа гарлаа");
    }
  }

  async function moveUnit(unitId: string, newParentId: string | null) {
    setError(null);
    setNotice(null);
    try {
      const res = await api<{ new_version?: number }>("/org/changes/apply", {
        method: "POST",
        body: { version, changes: [{ client_id: "move", operation: "move_unit", data: { unit_id: unitId, new_parent_id: newParentId } }] },
      });
      if (res.new_version) setVersion(res.new_version);
      setNotice("Нэгж зөөлөө.");
      await reload();
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : "Зөөхөд алдаа гарлаа");
    }
  }

  async function createPosition(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const res = await api<{ new_version?: number }>("/org/changes/apply", {
        method: "POST",
        body: {
          version,
          changes: [{ client_id: "new-pos", operation: "create_position", data: { org_unit_id: posUnit, title: posTitle, is_managerial: posMgr } }],
        },
      });
      if (res.new_version) setVersion(res.new_version);
      setNotice("Албан тушаал үүсгэлээ.");
      setPosTitle("");
      await reload();
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : "Хадгалахад алдаа гарлаа");
    }
  }

  async function assignReportingLine(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const res = await api<{ new_version?: number }>("/org/changes/apply", {
        method: "POST",
        body: {
          version,
          changes: [{
            client_id: "new-rl",
            operation: "set_reporting_line",
            data: { subordinate_membership_id: rlSub, manager_membership_id: rlMgr, line_type: "PRIMARY", effective_from: today },
          }],
        },
      });
      if (res.new_version) setVersion(res.new_version);
      setNotice("Харьяалал оноолоо.");
      setRlSub("");
      setRlMgr("");
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : "Онооход алдаа гарлаа");
    }
  }

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900">EduFlow · Бүтцийн редактор</h1>
        <button onClick={() => router.push("/dashboard")} className="text-sm text-slate-600 hover:text-slate-900">
          Самбар руу
        </button>
      </header>
      <div className="p-6 grid grid-cols-2 gap-6">
        <section>
          <h2 className="text-lg font-semibold text-slate-800 mb-3">Бүтэц</h2>
          {error && <p className="text-red-600 text-sm mb-2">{error}</p>}
          {notice && <p className="text-green-700 text-sm mb-2">{notice}</p>}
          <ul className="space-y-2">
            {units.map((u) => (
              <li key={u.id} className="bg-white rounded border border-slate-200 px-4 py-3" style={{ marginLeft: u.parent_id ? 24 : 0 }}>
                <div className="flex items-center justify-between">
                  <div>
                    <span className="font-medium text-slate-900">{u.name}</span>
                    <span className="ml-2 text-xs text-slate-500">{u.type_name}</span>
                    {u.head_name && <span className="ml-2 text-sm text-slate-600">· {u.head_name}</span>}
                  </div>
                  <select
                    className="text-xs border rounded px-2 py-1"
                    value={u.parent_id ?? ""}
                    onChange={(e) => moveUnit(u.id, e.target.value || null)}
                  >
                    <option value="">(үндсэн нэгж)</option>
                    {units.filter((p) => p.id !== u.id).map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h2 className="text-lg font-semibold text-slate-800 mb-3">Шинэ нэгж нэмэх</h2>
          <form onSubmit={createUnit} className="bg-white rounded border border-slate-200 p-4 space-y-3">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Нэр</label>
              <input
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="w-full border border-slate-300 rounded px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Төрөл</label>
              <select value={newTypeId} onChange={(e) => setNewTypeId(e.target.value)} className="w-full border border-slate-300 rounded px-3 py-2">
                {unitTypes.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Эцэг нэгж</label>
              <select value={newParent} onChange={(e) => setNewParent(e.target.value)} className="w-full border border-slate-300 rounded px-3 py-2">
                <option value="">(үндсэн нэгж)</option>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </select>
            </div>
            <button type="submit" className="bg-blue-600 text-white rounded px-4 py-2 font-medium hover:bg-blue-700">
              Үүсгэх
            </button>
          </form>

          <h2 className="text-lg font-semibold text-slate-800 mt-6 mb-3">Албан тушаал нэмэх</h2>
          <form onSubmit={createPosition} className="bg-white rounded border border-slate-200 p-4 space-y-3">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Нэгж</label>
              <select value={posUnit} onChange={(e) => setPosUnit(e.target.value)} className="w-full border border-slate-300 rounded px-3 py-2" required>
                <option value="" disabled>сонгох</option>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Албан тушаалын нэр</label>
              <input required value={posTitle} onChange={(e) => setPosTitle(e.target.value)} className="w-full border border-slate-300 rounded px-3 py-2" />
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={posMgr} onChange={(e) => setPosMgr(e.target.checked)} />
              Удирдлагын албан тушаал
            </label>
            <button type="submit" className="bg-blue-600 text-white rounded px-4 py-2 font-medium hover:bg-blue-700">
              Үүсгэх
            </button>
          </form>

          <h2 className="text-lg font-semibold text-slate-800 mt-6 mb-3">Шууд харьяалал оноох</h2>
          <form onSubmit={assignReportingLine} className="bg-white rounded border border-slate-200 p-4 space-y-3">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Харьяалагч (membership ID)</label>
              <input required value={rlSub} onChange={(e) => setRlSub(e.target.value)} className="w-full border border-slate-300 rounded px-3 py-2" placeholder="membership uuid" />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Дарга (membership ID)</label>
              <input required value={rlMgr} onChange={(e) => setRlMgr(e.target.value)} className="w-full border border-slate-300 rounded px-3 py-2" placeholder="membership uuid" />
            </div>
            <button type="submit" className="bg-blue-600 text-white rounded px-4 py-2 font-medium hover:bg-blue-700">
              Оноох
            </button>
          </form>
        </section>
      </div>
    </main>
  );
}
