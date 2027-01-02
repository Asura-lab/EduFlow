"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, getAccessToken } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
interface MemberOption {
  id: string;
  display_name: string;
  email: string;
}
interface TargetOption {
  id: string;
  name: string;
}
type TargetKind = "PERSON" | "ORG_UNIT" | "WORKING_GROUP";

import { BAND_LABEL, BAND_VARIANT } from "@/lib/labels";

function pct(v: number | null): string {
  return v === null ? "-" : `${v.toFixed(1)}%`;
}

export default function NewTaskPage() {
  const router = useRouter();
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [title, setTitle] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [hours, setHours] = useState("");
  const [priority, setPriority] = useState("MEDIUM");
  const [kind, setKind] = useState<TargetKind>("PERSON");
  const [targetId, setTargetId] = useState("");
  const [units, setUnits] = useState<TargetOption[]>([]);
  const [groups, setGroups] = useState<TargetOption[]>([]);
  const [preview, setPreview] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    if (!getAccessToken()) {
      router.push("/login");
      return;
    }
    Promise.all([
      api<MemberOption[]>("/tasks/assignable-members").then(setMembers),
      api<{ units: TargetOption[]; groups: TargetOption[] }>("/tasks/assignable-targets").then((t) => {
        setUnits(t.units);
        setGroups(t.groups);
      }),
    ]).catch((err) => setError(err instanceof Error ? err.message : "Ачааллахад алдаа гарлаа"));
  }, [router]);

  function onKindChange(v: string) {
    setKind(v as TargetKind);
    setTargetId("");
    setPreview(null);
  }

  const targetOptions =
    kind === "PERSON"
      ? members.map((m) => ({ id: m.id, name: `${m.display_name} (${m.email})` }))
      : kind === "ORG_UNIT"
        ? units.map((u) => ({ id: u.id, name: u.name }))
        : groups.map((g) => ({ id: g.id, name: g.name }));

  async function loadPreview() {
    setError(null);
    setPreview(null);
    if (kind !== "PERSON" || !targetId || !hours || !dueAt) return;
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
      const target =
        kind === "PERSON"
          ? { target_type: "PERSON", membership_id: targetId, requested_hours: Number(hours) }
          : kind === "ORG_UNIT"
            ? { target_type: "ORG_UNIT", org_unit_id: targetId, requested_hours: Number(hours) }
            : { target_type: "WORKING_GROUP", working_group_id: targetId, requested_hours: Number(hours) };
      const task = await api<{ id: string; task_code: string }>("/tasks", {
        method: "POST",
        body: {
          mode: "SUBMIT",
          title,
          due_at: new Date(dueAt).toISOString(),
          estimated_hours: Number(hours),
          priority,
          assignment_kind: "REQUEST",
          targets: [target],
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
    <main className="min-h-screen">
      <div className="mx-auto max-w-2xl space-y-4 p-6 lg:p-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Даалгавар өгөх</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Ачааллыг урьдчилан шалгаж, шууд удирдлагаар батлуулна.
          </p>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {done && (
          <p className="text-sm text-emerald-600">Даалгавар {done} батлах хүсэлт болгон илгээгдлээ.</p>
        )}
        <Card>
          <CardHeader>
            <CardTitle>Шинэ даалгавар</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={onSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="title">Гарчиг</Label>
                <Input id="title" required value={title} onChange={(e) => setTitle(e.target.value)} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label htmlFor="task-target-kind">Хэнд өгөх вэ</Label>
                  {/* ds-allow-native-select Radix combobox, not a native <select> */}
                  <Select value={kind} onValueChange={onKindChange}>
                    <SelectTrigger id="task-target-kind">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="PERSON">Хүн</SelectItem>
                      <SelectItem value="ORG_UNIT">Алба нэгж (тэнхим)</SelectItem>
                      <SelectItem value="WORKING_GROUP">Ажлын бүлэг</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="task-assignee">
                    {kind === "PERSON" ? "Хариуцагч" : kind === "ORG_UNIT" ? "Тэнхим / нэгж" : "Ажлын бүлэг"}
                  </Label>
                  {/* ds-allow-native-select Radix combobox, not a native <select> */}
                  <Select required value={targetId} onValueChange={setTargetId}>
                    <SelectTrigger id="task-assignee">
                      <SelectValue placeholder="Сонгох" />
                    </SelectTrigger>
                    <SelectContent>
                      {targetOptions.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-2">
                  <Label htmlFor="due">Дуусах огноо</Label>
                  <Input
                    id="due"
                    required
                    type="datetime-local"
                    value={dueAt}
                    onChange={(e) => setDueAt(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="hours">Төлөвлөсөн цаг</Label>
                  <Input
                    id="hours"
                    required
                    type="number"
                    min="0.5"
                    step="0.5"
                    value={hours}
                    onChange={(e) => setHours(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="task-priority">Чухал байдал</Label>
                  {/* ds-allow-native-select Radix combobox, not a native <select> */}
                  <Select value={priority} onValueChange={setPriority}>
                    <SelectTrigger id="task-priority">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="LOW">Бага</SelectItem>
                      <SelectItem value="MEDIUM">Дунд</SelectItem>
                      <SelectItem value="HIGH">Өндөр</SelectItem>
                      <SelectItem value="CRITICAL">Асар өндөр</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {kind === "PERSON" && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={loadPreview}
                  disabled={!targetId || !hours || !dueAt}
                  className="w-full"
                >
                  Ачааллыг урьдчилан харах
                </Button>
              )}
              {kind !== "PERSON" && (
                <p className="text-sm text-muted-foreground">
                  {kind === "ORG_UNIT"
                    ? "Тэнхим / нэгжид өгсөн даалгаврыг тухайн нэгжийн эрхлэгч баталж, гишүүдэд хуваарилна."
                    : "Ажлын бүлэгт өгсөн даалгаврыг бүлгийн дарга баталж, гишүүдэд хуваарилна."}
                </p>
              )}

              {preview && (
                <div className={`rounded-md border p-3 ${overloaded ? "border-destructive/50 bg-destructive/5" : "bg-muted/40"}`}>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-sm font-medium">
                      Оргил долоо хоног: {preview.peak_week_start} · {pct(preview.peak_week_projected_pct)}
                    </span>
                    <Badge variant={BAND_VARIANT[preview.band] ?? "secondary"}>{BAND_LABEL[preview.band] ?? preview.band}</Badge>
                  </div>
                  {overloaded && (
                    <p className="mb-2 text-xs text-destructive">
                      Хэт ачаалалтай тул батлахдаа шалтгаан бичих шаардлагатай болно.
                    </p>
                  )}
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="h-8 px-2 text-xs">Долоо хоног</TableHead>
                        <TableHead className="h-8 px-2 text-xs">Идэвхтэй</TableHead>
                        <TableHead className="h-8 px-2 text-xs">Хүлээгдэж</TableHead>
                        <TableHead className="h-8 px-2 text-xs">Нийт</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {preview.weekly_series.map((w) => (
                        <TableRow key={w.period_start}>
                          <TableCell className="px-2 py-1 text-xs">{w.period_start}</TableCell>
                          <TableCell className="px-2 py-1 text-xs">{pct(w.active_pct)}</TableCell>
                          <TableCell className="px-2 py-1 text-xs">{pct(w.reserved_pct)}</TableCell>
                          <TableCell className="px-2 py-1 text-xs font-semibold">{pct(w.projected_pct)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}

              <Button type="submit" disabled={submitting} className="w-full">
                {submitting ? "Илгээж байна..." : "Батлах хүсэлт илгээх"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
