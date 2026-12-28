"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, getAccessToken, ApiError } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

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

const CATEGORY_LABELS: Record<string, string> = {
  AD_HOC_TASK_FORCE: "Түр ажлын хэсэг",
  ACADEMIC_COUNCIL: "Академийн зөвлөл",
  ETHICS_COMMITTEE: "Ёс зүйн комисс",
  DISCIPLINARY_BOARD: "Дисциплиний зөвлөл",
  QUALITY_ASSURANCE: "Чанарын хангалт",
  ACCREDITATION_TEAM: "Аккредитацийн баг",
  EVENT_ORGANIZING_TEAM: "Арга хэмжээний баг",
  EXAM_COMMISSION: "Шалгалтын комисс",
};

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
    <main className="min-h-screen bg-background">
      <header className="flex items-center justify-between border-b px-6 py-4">
        <h1 className="text-xl font-bold tracking-tight">EduFlow · Бүтцийн редактор</h1>
        <Button variant="ghost" size="sm" onClick={() => router.push("/dashboard")}>
          Самбар руу
        </Button>
      </header>
      <div className="mx-auto grid max-w-7xl grid-cols-2 gap-6 p-6">
        <section className="col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Ажлын бүлэг, комисс</CardTitle>
            </CardHeader>
            <CardContent>
              {gError && <p className="mb-2 text-sm text-destructive">{gError}</p>}
              {gNotice && <p className="mb-2 text-sm text-emerald-600">{gNotice}</p>}
              <ul className="space-y-2">
                {groups.map((g) => (
                  <li key={g.id} className="flex items-center justify-between rounded-md border px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{g.name}</span>
                      <Badge variant="secondary">{CATEGORY_LABELS[g.body_category] ?? g.body_category}</Badge>
                      <Badge variant="outline">{g.lifespan_type}</Badge>
                      {g.chair_name && <span className="text-sm text-muted-foreground">· дарга: {g.chair_name}</span>}
                      <span className="text-xs text-muted-foreground">· {g.member_count} гишүүн</span>
                      {g.end_date && <span className="text-xs text-muted-foreground">· дуусах: {g.end_date}</span>}
                    </div>
                    <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => archiveGroup(g.id)}>
                      Архивлах
                    </Button>
                  </li>
                ))}
                {groups.length === 0 && <li className="text-sm text-muted-foreground">Бүлэг байхгүй.</li>}
              </ul>
            </CardContent>
          </Card>
        </section>

        <section>
          <Card>
            <CardHeader>
              <CardTitle>Бүтэц</CardTitle>
            </CardHeader>
            <CardContent>
              {error && <p className="mb-2 text-sm text-destructive">{error}</p>}
              {notice && <p className="mb-2 text-sm text-emerald-600">{notice}</p>}
              <ul className="space-y-2">
                {units.map((u) => (
                  <li key={u.id} className="rounded-md border px-4 py-3" style={{ marginLeft: u.parent_id ? 24 : 0 }}>
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <span className="font-medium">{u.name}</span>
                        <span className="ml-2 text-xs text-muted-foreground">{u.type_name}</span>
                        {u.head_name && <span className="ml-2 text-sm text-muted-foreground">· {u.head_name}</span>}
                      </div>
                      <Select value={u.parent_id ?? "__root__"} onValueChange={(v) => moveUnit(u.id, v === "__root__" ? null : v)}>
                        <SelectTrigger className="h-8 w-44 text-xs">
                          <SelectValue placeholder="(үндсэн нэгж)" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__root__">(үндсэн нэгж)</SelectItem>
                          {units.filter((p) => p.id !== u.id).map((p) => (
                            <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </section>

        <section className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Шинэ нэгж нэмэх</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={createUnit} className="space-y-3">
                <div className="space-y-2">
                  <Label htmlFor="unit-name">Нэр</Label>
                  <Input id="unit-name" required value={newName} onChange={(e) => setNewName(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label>Төрөл</Label>
                  <Select required value={newTypeId} onValueChange={setNewTypeId}>
                    <SelectTrigger>
                      <SelectValue placeholder="— Сонгох —" />
                    </SelectTrigger>
                    <SelectContent>
                      {unitTypes.map((t) => (
                        <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Эцэг нэгж</Label>
                  <Select value={newParent || "__root__"} onValueChange={(v) => setNewParent(v === "__root__" ? "" : v)}>
                    <SelectTrigger>
                      <SelectValue placeholder="(үндсэн нэгж)" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__root__">(үндсэн нэгж)</SelectItem>
                      {units.map((u) => (
                        <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button type="submit">Үүсгэх</Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Албан тушаал нэмэх</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={createPosition} className="space-y-3">
                <div className="space-y-2">
                  <Label>Нэгж</Label>
                  <Select required value={posUnit} onValueChange={setPosUnit}>
                    <SelectTrigger>
                      <SelectValue placeholder="сонгох" />
                    </SelectTrigger>
                    <SelectContent>
                      {units.map((u) => (
                        <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="pos-title">Албан тушаалын нэр</Label>
                  <Input id="pos-title" required value={posTitle} onChange={(e) => setPosTitle(e.target.value)} />
                </div>
                <div className="flex items-center gap-2">
                  <Checkbox id="pos-mgr" checked={posMgr} onCheckedChange={(v) => setPosMgr(v === true)} />
                  <Label htmlFor="pos-mgr">Удирдлагын албан тушаал</Label>
                </div>
                <Button type="submit">Үүсгэх</Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Шууд харьяалал оноох</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={assignReportingLine} className="space-y-3">
                <div className="space-y-2">
                  <Label htmlFor="rl-sub">Харьяалагч (membership ID)</Label>
                  <Input id="rl-sub" required value={rlSub} onChange={(e) => setRlSub(e.target.value)} placeholder="membership uuid" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="rl-mgr">Дарга (membership ID)</Label>
                  <Input id="rl-mgr" required value={rlMgr} onChange={(e) => setRlMgr(e.target.value)} placeholder="membership uuid" />
                </div>
                <Button type="submit">Оноох</Button>
              </form>
            </CardContent>
          </Card>
        </section>

        <section>
          <Card>
            <CardHeader>
              <CardTitle>Ажлын бүлэг үүсгэх</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={createGroup} className="space-y-3">
                <div className="space-y-2">
                  <Label htmlFor="g-name">Нэр</Label>
                  <Input id="g-name" required value={gName} onChange={(e) => setGName(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label>Ангилал</Label>
                  <Select value={gCategory} onValueChange={setGCategory}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(CATEGORY_LABELS).map(([v, l]) => (
                        <SelectItem key={v} value={v}>{l}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="g-chair">Дарга (membership ID)</Label>
                  <Input id="g-chair" required value={gChair} onChange={(e) => setGChair(e.target.value)} placeholder="membership uuid" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="g-secretary">Нарийн бичгийн дарга (membership ID, сонголттой)</Label>
                  <Input id="g-secretary" value={gSecretary} onChange={(e) => setGSecretary(e.target.value)} placeholder="membership uuid" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="g-start">Эхлэх огноо</Label>
                    <Input id="g-start" required type="date" value={gStart} onChange={(e) => setGStart(e.target.value)} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="g-end">Дуусах огноо (түр бол заавал)</Label>
                    <Input id="g-end" type="date" value={gEnd} onChange={(e) => setGEnd(e.target.value)} />
                  </div>
                </div>
                <Button type="submit">Үүсгэх</Button>
              </form>
            </CardContent>
          </Card>
        </section>

        <section>
          <Card>
            <CardHeader>
              <CardTitle>Бүлгийн холбоос</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={createGroupLink} className="space-y-3">
                <div className="space-y-2">
                  <Label>Бүлэг A</Label>
                  <Select required value={linkA} onValueChange={setLinkA}>
                    <SelectTrigger>
                      <SelectValue placeholder="сонгох" />
                    </SelectTrigger>
                    <SelectContent>
                      {groups.map((g) => (
                        <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Бүлэг B</Label>
                  <Select required value={linkB} onValueChange={setLinkB}>
                    <SelectTrigger>
                      <SelectValue placeholder="сонгох" />
                    </SelectTrigger>
                    <SelectContent>
                      {groups.filter((g) => g.id !== linkA).map((g) => (
                        <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="link-from">Хүчинтэй эхлэх</Label>
                    <Input id="link-from" required type="date" value={linkFrom} onChange={(e) => setLinkFrom(e.target.value)} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="link-to">Хүчинтэй дуусах</Label>
                    <Input id="link-to" type="date" value={linkTo} onChange={(e) => setLinkTo(e.target.value)} />
                  </div>
                </div>
                <Button type="submit" disabled={groups.length < 2}>Холбох</Button>
                {groups.length < 2 && <p className="text-xs text-muted-foreground">Холбоход хоёр бүлэг хэрэгтэй.</p>}
              </form>

              <ul className="space-y-2">
                {links.map((l) => (
                  <li key={l.id} className="flex items-center justify-between rounded-md border px-4 py-3">
                    <div>
                      <span className="text-sm">{l.group_a_name} ↔ {l.group_b_name}</span>
                      <span className="ml-2 text-xs text-muted-foreground">{l.valid_from} - {l.valid_to ?? "өнөөдөр"}</span>
                    </div>
                    {!l.valid_to && (
                      <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => closeGroupLink(l.id)}>
                        Хаах
                      </Button>
                    )}
                  </li>
                ))}
                {links.length === 0 && <li className="text-sm text-muted-foreground">Холбоос байхгүй.</li>}
              </ul>
            </CardContent>
          </Card>
        </section>
      </div>
    </main>
  );
}
