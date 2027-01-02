"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ClipboardCheck, X } from "lucide-react";
import { api, getAccessToken, ApiError } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface InboxRow {
  step_id: string;
  step_version: number;
  approval_request_id: string;
  step_order: number;
  sla_due_at: string | null;
  request_status: string;
  subject_kind: string;
  target_type: string | null;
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

const PRIORITY_VARIANT: Record<string, "secondary" | "default" | "outline" | "destructive"> = {
  LOW: "secondary",
  MEDIUM: "default",
  HIGH: "outline",
  CRITICAL: "destructive",
};

const PRIORITY_LABEL: Record<string, string> = {
  LOW: "Бага",
  MEDIUM: "Дунд",
  HIGH: "Өндөр",
  CRITICAL: "Асар өндөр",
};

export default function ApprovalsPage() {
  const router = useRouter();
  const [rows, setRows] = useState<InboxRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState<Record<string, string>>({});
  const [members, setMembers] = useState<{ id: string; display_name: string }[]>([]);
  const [dist, setDist] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!getAccessToken()) {
      router.push("/login");
      return;
    }
    // Only approvers have an inbox; everyone else gets bounced instead of a 403.
    api<{ permissions: string[] }>("/auth/me")
      .then((me) => {
        if (!me.permissions.includes("approval:read_inbox")) {
          router.push("/dashboard");
          return;
        }
        return api<{ data: InboxRow[] } | InboxRow[]>("/approvals/inbox").then((d) =>
          setRows(Array.isArray(d) ? d : d.data),
        );
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Ачааллахад алдаа гарлаа"));
    api<{ id: string; display_name: string }[]>("/tasks/assignable-members")
      .then(setMembers)
      .catch(() => {});
  }, [router]);

  async function decide(row: InboxRow, action_type: string) {
    setError(null);
    setNotice(null);
    const needsDist = (row.target_type === "ORG_UNIT" || row.target_type === "WORKING_GROUP") && action_type !== "REJECT";
    const picked = dist[row.step_id] ?? [];
    if (needsDist && picked.length === 0) {
      setError("Хариуцагч гишүүнийг дор хаяж нэгийг сонгоно уу.");
      return;
    }
    setBusy(row.step_id);
    try {
      const total = row.estimated_hours && row.estimated_hours > 0 ? row.estimated_hours : picked.length;
      const each = Math.max(0.5, Math.round((total / Math.max(1, picked.length)) * 2) / 2);
      await api(`/approvals/steps/${row.step_id}/actions`, {
        method: "POST",
        body: {
          action_type,
          version: row.step_version,
          reason: reason[row.step_id] || undefined,
          ...(needsDist
            ? {
                distribution: {
                  mode: "SELECT_MEMBERS",
                  members: picked.map((id) => ({ membership_id: id, hours: each })),
                },
              }
            : {}),
        },
      });
      setRows((prev) => prev.filter((r) => r.step_id !== row.step_id));
      const actionLabel: Record<string, string> = {
        APPROVE: "Зөвшөөрлөө",
        REJECT: "Татгалзлаа",
        ACKNOWLEDGE_DISPATCH: "Хүлээн авлаа",
        DELEGATE: "Шилжүүллээ",
        COUNTER_PROPOSE: "Өөрчлөлт санал болголоо",
        REQUEST_ADJUSTMENT: "Өөрчлөлт хүслээ",
      };
      setNotice(`${row.task_code ?? row.subject_kind}: ${actionLabel[action_type] ?? action_type}.`);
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
    <main className="min-h-screen">
      <div className="mx-auto max-w-4xl space-y-4 p-6 lg:p-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Батлах хүсэлтүүд</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Танд хуваарилагдсан батлах алхмууд.
          </p>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {notice && <p className="text-sm text-emerald-600">{notice}</p>}
        {rows.length === 0 && !error && (
          <Card>
            <CardContent className="flex flex-col items-center gap-2 py-12 text-center">
              <ClipboardCheck className="h-8 w-8 text-muted-foreground/50" />
              <p className="text-sm font-medium">Хүлээгдэж буй хүсэлт байхгүй</p>
              <p className="text-sm text-muted-foreground">Шинэ хүсэлт ирэхэд энд харагдана.</p>
            </CardContent>
          </Card>
        )}
        {rows.map((row) => {
          const isDirective = row.assignment_kind === "DIRECTIVE";
          return (
            <Card key={row.step_id}>
              <CardContent className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{row.title ?? row.subject_kind}</span>
                      {row.task_code && <span className="text-xs text-muted-foreground">{row.task_code}</span>}
                      {row.task_priority && (
                        <Badge variant={PRIORITY_VARIANT[row.task_priority] ?? "secondary"}>
                          {PRIORITY_LABEL[row.task_priority] ?? row.task_priority}
                        </Badge>
                      )}
                      <Badge variant={isDirective ? "destructive" : "secondary"}>
                        {isDirective ? "ТУШААЛ" : "ХҮСЭЛТ"}
                      </Badge>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Өгсөн: {row.requester_name}
                      {row.due_at && ` · Дуусах: ${new Date(row.due_at).toLocaleDateString("mn-MN")}`}
                      {row.estimated_hours != null && ` · ${row.estimated_hours} ц`}
                      {row.original_approver_name && ` · (орлон: ${row.approver_name})`}
                    </p>
                  </div>
                  {row.sla_due_at && (
                    <span className="whitespace-nowrap text-xs text-muted-foreground">
                      SLA: {new Date(row.sla_due_at).toLocaleString("mn-MN")}
                    </span>
                  )}
                </div>
                {(row.target_type === "ORG_UNIT" || row.target_type === "WORKING_GROUP") && (
                  <div className="mt-3 space-y-2">
                    <Label htmlFor={`dist-${row.step_id}`}>
                      {row.target_type === "ORG_UNIT" ? "Тэнхим / нэгжийн хариуцагчид" : "Ажлын бүлгийн хариуцагчид"}
                    </Label>
                    {/* ds-allow-native-select Radix combobox, not a native <select> */}
                    <Select
                      value={(dist[row.step_id] ?? [])[0] ?? ""}
                      onValueChange={(v) => setDist((prev) => ({ ...prev, [row.step_id]: v ? [v] : [] }))}
                    >
                      <SelectTrigger id={`dist-${row.step_id}`}>
                        <SelectValue placeholder="Гишүүн сонгох" />
                      </SelectTrigger>
                      <SelectContent>
                        {members.map((m) => (
                          <SelectItem key={m.id} value={m.id}>
                            {m.display_name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">
                      Сонгосон гишүүдэд цаг тэнцүү хуваарилагдана.
                    </p>
                  </div>
                )}
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <Input
                    aria-label="Тайлбар / шалтгаан"
                    value={reason[row.step_id] ?? ""}
                    onChange={(e) => setReason((prev) => ({ ...prev, [row.step_id]: e.target.value }))}
                    placeholder="Тайлбар / шалтгаан (хэт ачаалалтай үед заавал)"
                    className="flex-1"
                  />
                  <div className="flex gap-2">
                    <Button
                      disabled={busy === row.step_id}
                      onClick={() => decide(row, isDirective ? "ACKNOWLEDGE_DISPATCH" : "APPROVE")}
                    >
                      <Check />
                      {isDirective ? "Хүлээн авах" : "Зөвшөөрөх"}
                    </Button>
                    {!isDirective && (
                      <Button
                        variant="destructive"
                        disabled={busy === row.step_id}
                        onClick={() => decide(row, "REJECT")}
                      >
                        <X />
                        Татгалзах
                      </Button>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </main>
  );
}
