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
interface Group {
  id: string;
  name: string;
  body_category: string;
  lifespan_type: string;
  chair_name: string | null;
  secretary_name: string | null;
  start_date: string;
  end_date: string | null;
  member_count: number;
}
interface GroupLink {
  id: string;
  group_a: string;
  group_b: string;
  group_a_name: string;
  group_b_name: string;
  valid_from: string;
  valid_to: string | null;
}
interface MemberRow {
  id: string;
  display_name: string;
  email: string;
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
  const [groups, setGroups] = useState<Group[]>([]);
  const [links, setLinks] = useState<GroupLink[]>([]);
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [gName, setGName] = useState("");
  const [gCategory, setGCategory] = useState("AD_HOC_TASK_FORCE");
  const [gChair, setGChair] = useState("");
  const [gSecretary, setGSecretary] = useState("");
  const [gStart, setGStart] = useState("");
  const [gEnd, setGEnd] = useState("");
  const [linkA, setLinkA] = useState("");
  const [linkB, setLinkB] = useState("");
  const [linkFrom, setLinkFrom] = useState("");
  const [linkTo, setLinkTo] = useState("");
  const [gError, setGError] = useState<string | null>(null);
  const [gNotice, setGNotice] = useState<string | null>(null);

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
      const [tree, types, grps, lnks, mems] = await Promise.all([
        api<OrgUnit[]>("/org/tree"),
        api<UnitType[]>("/org/unit-types"),
        api<Group[]>("/org/working-groups"),
        api<GroupLink[]>("/org/group-links"),
        api<MemberRow[]>("/admin/users"),
      ]);
      setUnits(tree);
      setUnitTypes(types);
      if (types.length > 0 && types[0]) setNewTypeId((prev) => prev || types[0]!.id);
      setGroups(grps);
      setLinks(lnks);
      setMembers(mems);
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

  async function createGroup(e: React.FormEvent) {
    e.preventDefault();
    setGError(null);
    setGNotice(null);
    try {
      await api("/org/working-groups", {
        method: "POST",
        body: {
          name: gName,
          body_category: gCategory,
          chair_id: gChair,
          secretary_id: gSecretary || null,
          start_date: gStart,
          end_date: gEnd || null,
        },
      });
      setGNotice("Бүлэг үүсгэлээ.");
      setGName("");
      setGChair("");
      setGSecretary("");
      setGStart("");
      setGEnd("");
      await reload();
    } catch (err) {
      setGError(err instanceof ApiError ? `${err.code}: ${err.message}` : "Бүлэг үүсгэхэд алдаа гарлаа");
    }
  }

  async function archiveGroup(id: string) {
    setGError(null);
    setGNotice(null);
    try {
      await api(`/org/working-groups/${id}`, { method: "PATCH", body: { archived: true } });
      setGNotice("Бүлэг архивлав.");
      await reload();
    } catch (err) {
      setGError(err instanceof ApiError ? `${err.code}: ${err.message}` : "Архивлахад алдаа гарлаа");
    }
  }

  async function createGroupLink(e: React.FormEvent) {
    e.preventDefault();
    setGError(null);
    setGNotice(null);
    try {
      await api("/org/group-links", {
        method: "POST",
        body: { group_a: linkA, group_b: linkB, valid_from: linkFrom, valid_to: linkTo || null },
      });
      setGNotice("Холбоос үүсгэлээ.");
      setLinkA("");
      setLinkB("");
      setLinkFrom("");
      setLinkTo("");
      await reload();
    } catch (err) {
      setGError(err instanceof ApiError ? `${err.code}: ${err.message}` : "Холбоос үүсгэхэд алдаа гарлаа");
    }
  }

  async function closeGroupLink(id: string) {
    setGError(null);
    setGNotice(null);
    try {
      const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      await api(`/org/group-links/${id}`, { method: "PATCH", body: { valid_to: yesterday } });
      setGNotice("Холбоос хаалттай боллоо.");
      await reload();
    } catch (err) {
      setGError(err instanceof ApiError ? `${err.code}: ${err.message}` : "Хаахад алдаа гарлаа");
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
        <section className="col-span-2">
          <h2 className="text-lg font-semibold text-slate-800 mb-3">Ажлын бүлэг, комисс</h2>
          {gError && <p className="text-red-600 text-sm mb-2">{gError}</p>}
          {gNotice && <p className="text-green-700 text-sm mb-2">{gNotice}</p>}
          <ul className="space-y-2 mb-4">
            {groups.map((g) => (
              <li key={g.id} className="bg-white rounded border border-slate-200 px-4 py-3 flex items-center justify-between">
                <div>
                  <span className="font-medium text-slate-900">{g.name}</span>
                  <span className="ml-2 text-xs text-slate-500">{g.body_category}</span>
                  <span className="ml-2 text-xs text-slate-500">{g.lifespan_type}</span>
                  {g.chair_name && <span className="ml-2 text-sm text-slate-600">· дарга: {g.chair_name}</span>}
                  <span className="ml-2 text-xs text-slate-500">· {g.member_count} гишүүн</span>
                  {g.end_date && <span className="ml-2 text-xs text-slate-500">· дуусах: {g.end_date}</span>}
                </div>
                <button onClick={() => archiveGroup(g.id)} className="text-xs text-red-600 hover:text-red-800">
                  Архивлах
                </button>
              </li>
            ))}
            {groups.length === 0 && <li className="text-sm text-slate-500">Бүлэг байхгүй.</li>}
          </ul>
        </section>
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

        <section>
          <h2 className="text-lg font-semibold text-slate-800 mt-6 mb-3">Ажлын бүлэг үүсгэх</h2>
          <form onSubmit={createGroup} className="bg-white rounded border border-slate-200 p-4 space-y-3">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Нэр</label>
              <input required value={gName} onChange={(e) => setGName(e.target.value)} className="w-full border border-slate-300 rounded px-3 py-2" />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Ангилал</label>
              <select value={gCategory} onChange={(e) => setGCategory(e.target.value)} className="w-full border border-slate-300 rounded px-3 py-2">
                <option value="AD_HOC_TASK_FORCE">Түр ажлын хэсэг</option>
                <option value="ACADEMIC_COUNCIL">Академийн зөвлөл</option>
                <option value="ETHICS_COMMITTEE">Ёс зүйн комисс</option>
                <option value="DISCIPLINARY_BOARD">Дисциплиний зөвлөл</option>
                <option value="QUALITY_ASSURANCE">Чанарын хангалт</option>
                <option value="ACCREDITATION_TEAM">Аккредитацийн баг</option>
                <option value="EVENT_ORGANIZING_TEAM">Арга хэмжээний баг</option>
                <option value="EXAM_COMMISSION">Шалгалтын комисс</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Дарга (membership ID)</label>
              <input required value={gChair} onChange={(e) => setGChair(e.target.value)} className="w-full border border-slate-300 rounded px-3 py-2" placeholder="membership uuid" />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Нарийн бичгийн дарга (membership ID, сонголттой)</label>
              <input value={gSecretary} onChange={(e) => setGSecretary(e.target.value)} className="w-full border border-slate-300 rounded px-3 py-2" placeholder="membership uuid" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Эхлэх огноо</label>
                <input required type="date" value={gStart} onChange={(e) => setGStart(e.target.value)} className="w-full border border-slate-300 rounded px-3 py-2" />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Дуусах огноо (түр бол заавал)</label>
                <input type="date" value={gEnd} onChange={(e) => setGEnd(e.target.value)} className="w-full border border-slate-300 rounded px-3 py-2" />
              </div>
            </div>
            <button type="submit" className="bg-blue-600 text-white rounded px-4 py-2 font-medium hover:bg-blue-700">
              Үүсгэх
            </button>
          </form>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-800 mb-3">Бүлгийн холбоос</h2>
          <form onSubmit={createGroupLink} className="bg-white rounded border border-slate-200 p-4 space-y-3">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Бүлэг A</label>
              <select required value={linkA} onChange={(e) => setLinkA(e.target.value)} className="w-full border border-slate-300 rounded px-3 py-2">
                <option value="" disabled>сонгох</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Бүлэг B</label>
              <select required value={linkB} onChange={(e) => setLinkB(e.target.value)} className="w-full border border-slate-300 rounded px-3 py-2">
                <option value="" disabled>сонгох</option>
                {groups.filter((g) => g.id !== linkA).map((g) => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Хүчинтэй эхлэх</label>
                <input required type="date" value={linkFrom} onChange={(e) => setLinkFrom(e.target.value)} className="w-full border border-slate-300 rounded px-3 py-2" />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Хүчинтэй дуусах</label>
                <input type="date" value={linkTo} onChange={(e) => setLinkTo(e.target.value)} className="w-full border border-slate-300 rounded px-3 py-2" />
              </div>
            </div>
            <button type="submit" className="bg-blue-600 text-white rounded px-4 py-2 font-medium hover:bg-blue-700" disabled={groups.length < 2}>
              Холбох
            </button>
            {groups.length < 2 && <p className="text-xs text-slate-500">Холбоход хоёр бүлэг хэрэгтэй.</p>}
          </form>

          <ul className="space-y-2 mt-4">
            {links.map((l) => (
              <li key={l.id} className="bg-white rounded border border-slate-200 px-4 py-3 flex items-center justify-between">
                <div>
                  <span className="text-sm text-slate-900">{l.group_a_name} ↔ {l.group_b_name}</span>
                  <span className="ml-2 text-xs text-slate-500">{l.valid_from} - {l.valid_to ?? "өнөөдөр"}</span>
                </div>
                {!l.valid_to && (
                  <button onClick={() => closeGroupLink(l.id)} className="text-xs text-red-600 hover:text-red-800">
                    Хаах
                  </button>
                )}
              </li>
            ))}
            {links.length === 0 && <li className="text-sm text-slate-500">Холбоос байхгүй.</li>}
          </ul>
        </section>
      </div>
    </main>
  );
}
