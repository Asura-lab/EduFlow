"use client";

// Org chart (diagram + list views) with member drawer. Admin-only surface:
// used from /admin/org. Staff never see the structure tree.
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Users, X } from "lucide-react";
import { api } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export interface OrgUnit {
  id: string;
  parent_id: string | null;
  name: string;
  type_name: string;
  head_name: string | null;
  head_title?: string | null;
}

interface Member {
  membership_id: string;
  display_name: string;
  email: string;
  position_title: string;
  is_managerial: boolean;
  is_primary: boolean;
  fte_ratio: string;
}

const EMPTY: Member[] = [];

function buildTree(units: OrgUnit[]) {
  const byId = new Map(units.map((u) => [u.id, u]));
  const children = new Map<string, OrgUnit[]>();
  const roots: OrgUnit[] = [];
  for (const u of units) {
    if (u.parent_id && byId.has(u.parent_id)) {
      const arr = children.get(u.parent_id) ?? [];
      arr.push(u);
      children.set(u.parent_id, arr);
    } else {
      roots.push(u);
    }
  }
  return { roots, children };
}

function TreeNode({
  unit,
  children,
  depth,
  expanded,
  onToggle,
  onOpen,
}: {
  unit: OrgUnit;
  children: Map<string, OrgUnit[]>;
  depth: number;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  onOpen: (unit: OrgUnit) => void;
}) {
  const kids = children.get(unit.id) ?? [];
  const isOpen = expanded.has(unit.id);
  const hasKids = kids.length > 0;
  return (
    <li className="relative">
      <div
        className={cn(
          "flex items-center gap-2 rounded-lg border bg-card px-3 py-2.5 shadow-sm transition-colors hover:border-primary/40",
          depth === 0 && "border-primary/30 bg-primary/5",
        )}
      >
        {hasKids ? (
          <button
            type="button"
            aria-label={isOpen ? "Хумих" : "Дэлгэх"}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={() => onToggle(unit.id)}
          >
            {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
        ) : (
          <span className="w-6 shrink-0" />
        )}
        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpen(unit)}>
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{unit.name}</span>
            <Badge variant="secondary">{unit.type_name}</Badge>
            {hasKids && (
              <Badge variant="outline" className="gap-1">
                <Users className="h-3 w-3" />
                {kids.length} дэд нэгж
              </Badge>
            )}
          </span>
          {unit.head_name && (
            <span className="mt-0.5 block truncate text-sm text-muted-foreground">
              {unit.head_title ? `${unit.head_title} · ` : ""}
              {unit.head_name}
            </span>
          )}
        </button>
      </div>
      {hasKids && isOpen && (
        <ul className="relative ml-6 mt-2 space-y-2 border-l-2 border-border pl-4">
          {kids.map((k) => (
            <TreeNode
              key={k.id}
              unit={k}
              children={children}
              depth={depth + 1}
              expanded={expanded}
              onToggle={onToggle}
              onOpen={onOpen}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

// Horizontal org chart: parent box centered, children spread below, connector
// lines drawn with before/after half-rails on each node (classic CSS tree).
function ChartNode({
  unit,
  children,
  expanded,
  onToggle,
  onOpen,
}: {
  unit: OrgUnit;
  children: Map<string, OrgUnit[]>;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  onOpen: (unit: OrgUnit) => void;
}) {
  const kids = children.get(unit.id) ?? [];
  const isOpen = expanded.has(unit.id);
  const hasKids = kids.length > 0;
  return (
    <li className="relative flex flex-col items-center px-1.5 pt-6 before:absolute before:top-0 before:right-1/2 before:h-px before:w-1/2 before:bg-border after:absolute after:top-0 after:left-1/2 after:h-px after:w-1/2 after:bg-border first:before:hidden last:after:hidden">
      {unit.parent_id && (
        <span aria-hidden className="absolute top-0 left-1/2 h-6 w-px -translate-x-1/2 bg-border" />
      )}
      <div className="z-10 flex w-36 flex-col items-center rounded-lg border bg-card px-2 py-2 text-center shadow-sm transition-colors hover:border-primary/50">
        <button
          type="button"
          onClick={() => onOpen(unit)}
          className="flex min-h-12 w-full items-center justify-center text-sm font-semibold leading-snug [overflow-wrap:anywhere]"
          aria-label={`${unit.name} гишүүдийг харах`}
        >
          {unit.name}
        </button>
        {unit.head_name && (
          <span className="mt-0.5 w-full truncate text-xs text-muted-foreground">{unit.head_name}</span>
        )}
        {hasKids && (
          <button
            type="button"
            aria-label={isOpen ? "Хумих" : "Дэлгэх"}
            className="mt-1 inline-flex h-12 min-w-12 items-center justify-center gap-0.5 rounded px-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={(e) => {
              e.stopPropagation();
              onToggle(unit.id);
            }}
          >
            {isOpen ? "−" : "+"} {kids.length}
          </button>
        )}
      </div>
      {hasKids && isOpen && (
        <>
          <span aria-hidden className="h-6 w-px bg-border" />
          <ul className="flex items-start justify-center">
            {kids.map((k) => (
              <ChartNode
                key={k.id}
                unit={k}
                children={children}
                expanded={expanded}
                onToggle={onToggle}
                onOpen={onOpen}
              />
            ))}
          </ul>
        </>
      )}
    </li>
  );
}

function UnitDrawer({
  unit,
  onClose,
}: {
  unit: OrgUnit | null;
  onClose: () => void;
}) {
  const [members, setMembers] = useState<Member[]>(EMPTY);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!unit) return;
    setLoading(true);
    setError(null);
    setMembers(EMPTY);
    api<Member[]>(`/org/units/${unit.id}/members`)
      .then(setMembers)
      .catch((err) => setError(err instanceof Error ? err.message : "Гишүүдийг ачааллахад алдаа гарлаа"))
      .finally(() => setLoading(false));
  }, [unit]);

  useEffect(() => {
    if (!unit) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [unit, onClose]);

  if (!unit) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={unit.name}>
      <button type="button" aria-label="Хаах" className="absolute inset-0 bg-black/40" onClick={onClose} />
      <aside className="relative flex w-full max-w-md flex-col bg-background shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold">{unit.name}</h2>
            <p className="text-sm text-muted-foreground">
              {unit.type_name}
              {unit.head_name && ` · ${unit.head_title ?? "Эрхлэгч"}: ${unit.head_name}`}
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Хаах">
            <X className="h-4 w-4" />
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-medium">
            <Users className="h-4 w-4" />
            Хэн ажилладаг вэ ({members.length})
          </h3>
          {loading && <p className="text-sm text-muted-foreground">Ачаалж байна…</p>}
          {error && <p className="text-sm text-destructive">{error}</p>}
          {!loading && !error && members.length === 0 && (
            <p className="text-sm text-muted-foreground">Энэ нэгжид идэвхтэй томилгоотой хүн алга байна.</p>
          )}
          <ul className="space-y-2">
            {members.map((m) => (
              <li key={m.membership_id} className="rounded-md border px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{m.display_name}</span>
                  {m.is_managerial && <Badge>Удирдлага</Badge>}
                  {m.is_primary && <Badge variant="secondary">Үндсэн</Badge>}
                </div>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  {m.position_title} · {m.email}
                  {Number(m.fte_ratio) < 1 && ` · ${m.fte_ratio}`}
                </p>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}

export default function OrgChart({ units }: { units: OrgUnit[] }) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<OrgUnit | null>(null);
  const [view, setView] = useState<"chart" | "list">("chart");
  const [userScale, setUserScale] = useState<number | null>(null);
  const panRef = useRef({ dragging: false, startX: 0, startY: 0, scrollLeft: 0, scrollTop: 0 });
  const [panning, setPanning] = useState(false);
  const chartRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Expand everything by default: the chart shows the whole structure at once.
    setExpanded(new Set(units.map((u) => u.id)));
  }, [units]);

  const { roots, children } = useMemo(() => buildTree(units), [units]);

  const [fitScale, setFitScale] = useState(1);
  useEffect(() => {
    const el = chartRef.current;
    if (!el) return;
    const fit = () => {
      const content = el.scrollWidth;
      const visible = el.clientWidth;
      setFitScale(visible < content ? Math.max(0.5, visible / content) : 1);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [units, expanded, view]);
  const chartScale = userScale ?? fitScale;

  const onChartWheel = (e: React.WheelEvent) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    setUserScale((prev) => {
      const cur = prev ?? fitScale;
      return Math.min(2, Math.max(0.3, cur * (e.deltaY < 0 ? 1.1 : 0.9)));
    });
  };

  const onPanStart = (e: React.MouseEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    const el = chartRef.current;
    if (!el) return;
    panRef.current = { dragging: true, startX: e.pageX - el.offsetLeft, startY: e.pageY - el.offsetTop, scrollLeft: el.scrollLeft, scrollTop: el.scrollTop };
    setPanning(true);
  };
  const onPanMove = (e: React.MouseEvent) => {
    const el = chartRef.current;
    if (!panRef.current.dragging || !el) return;
    e.preventDefault();
    el.scrollLeft = panRef.current.scrollLeft - (e.pageX - el.offsetLeft - panRef.current.startX);
    el.scrollTop = panRef.current.scrollTop - (e.pageY - el.offsetTop - panRef.current.startY);
  };
  const onPanEnd = () => {
    panRef.current.dragging = false;
    setPanning(false);
  };

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <div>
          <CardTitle className="text-base">Байгууллагын бүтэц</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">
            Нэгж дээр дарахад дотор нь хэн ажиллаж байгааг харна.
          </p>
        </div>
        <div className="flex rounded-lg border p-0.5">
          {(["chart", "list"] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                view === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {v === "chart" ? "Диаграмм" : "Жагсаалт"}
            </button>
          ))}
        </div>
      </CardHeader>
      <CardContent>
        {view === "chart" ? (
          <div className="relative">
            <div className="absolute right-2 top-2 z-20 flex items-center gap-1 rounded-md border bg-card p-0.5 shadow-sm">
              <button
                type="button"
                aria-label="Жижигрүүлэх"
                className="inline-flex h-8 min-w-8 items-center justify-center rounded px-2 py-0.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
                onClick={() => setUserScale((prev) => Math.max(0.3, (prev ?? fitScale) - 0.15))}
              >
                −
              </button>
              <button
                type="button"
                aria-label="Өөрийн хэмжээ"
                className="inline-flex h-8 min-w-8 items-center justify-center rounded px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground hover:bg-accent hover:text-foreground"
                onClick={() => setUserScale(null)}
                title="Авто багтаамж руу буцах"
              >
                {Math.round(chartScale * 100)}%
              </button>
              <button
                type="button"
                aria-label="Томруулах"
                className="inline-flex h-8 min-w-8 items-center justify-center rounded px-2 py-0.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
                onClick={() => setUserScale((prev) => Math.min(2, (prev ?? fitScale) + 0.15))}
              >
                +
              </button>
            </div>
            <div
              ref={chartRef}
              className={cn("overflow-x-auto pb-4", panning ? "cursor-grabbing select-none" : "cursor-grab")}
              onWheel={onChartWheel}
              onMouseDown={onPanStart}
              onMouseMove={onPanMove}
              onMouseUp={onPanEnd}
              onMouseLeave={onPanEnd}
            >
              <ul
                className="flex min-w-max items-start justify-center"
                style={{
                  transform: `scale(${chartScale})`,
                  transformOrigin: "top left",
                  width: chartScale < 1 ? `${100 / chartScale}%` : undefined,
                }}
              >
                {roots.map((u) => (
                  <ChartNode
                    key={u.id}
                    unit={u}
                    children={children}
                    expanded={expanded}
                    onToggle={toggle}
                    onOpen={setSelected}
                  />
                ))}
              </ul>
            </div>
          </div>
        ) : (
          <ul className="space-y-2">
            {roots.map((u) => (
              <TreeNode
                key={u.id}
                unit={u}
                children={children}
                depth={0}
                expanded={expanded}
                onToggle={toggle}
                onOpen={setSelected}
              />
            ))}
            {units.length === 0 && (
              <li className="text-sm text-muted-foreground">Бүтэц хоосон байна.</li>
            )}
          </ul>
        )}
      </CardContent>
      <UnitDrawer unit={selected} onClose={() => setSelected(null)} />
    </>
  );
}
