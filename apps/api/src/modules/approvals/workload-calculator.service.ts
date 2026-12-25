import { Inject, Injectable } from "@nestjs/common";
import { DB_POOL, type DBPool } from "../../platform/db/db-tokens.js";
import { type QueryableClient } from "../../platform/db/transaction.js";

export interface WorkloadConfig {
  hours_weight_alpha: number;
  max_concurrent_tasks: number;
  task_count_cap: number;
  priority_weights: Record<string, number>;
  overdue_multiplier: number;
  unestimated_default_hours: number;
  default_weekly_hours: number;
  count_mode: "REMAINING_LOGGED" | "PROGRESS_PCT";
}

export interface WeeklySeries {
  period_start: string;
  capacity_hours: number;
  active_pct: number | null;
  reserved_pct: number | null;
  projected_pct: number | null;
  status: "OK" | "NO_CAPACITY_IDLE" | "NO_CAPACITY_OVERLOADED";
}

export interface WorkloadSnapshot {
  membership_id: string;
  peak_week_start: string | null;
  peak_week_projected_pct: number | null;
  band: string;
  weekly_series: WeeklySeries[];
}

const DEFAULT_CONFIG: WorkloadConfig = {
  hours_weight_alpha: 0.75,
  max_concurrent_tasks: 8,
  task_count_cap: 1.5,
  priority_weights: { LOW: 0.8, MEDIUM: 1.0, HIGH: 1.25, CRITICAL: 1.5 },
  overdue_multiplier: 1.2,
  unestimated_default_hours: 2.0,
  default_weekly_hours: 40.0,
  count_mode: "REMAINING_LOGGED",
};

function isoWeekMonday(d: Date): string {
  const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() - (day - 1));
  return utc.toISOString().slice(0, 10);
}

function bandOf(pct: number | null): string {
  if (pct === null) return "NO_CAPACITY";
  if (pct < 50) return "UNDERLOADED";
  if (pct < 70) return "AVAILABLE";
  if (pct < 85) return "OPTIMAL";
  if (pct < 100) return "WARNING";
  return "OVERLOADED";
}

// Hybrid time-phased workload calculator (ADR-04, workload-calculation-engine.md).
// DECIDE path always reads fresh inside the caller's transaction (no snapshot cache).
@Injectable()
export class WorkloadCalculatorService {
  constructor(@Inject(DB_POOL) private readonly pool: DBPool) {}

  async loadConfig(tenantId: string, tx: QueryableClient): Promise<WorkloadConfig> {
    const res = await tx.query<{ workload_config: WorkloadConfig }>(
      "SELECT workload_config FROM tenant_settings WHERE tenant_id = $1",
      [tenantId],
    );
    const cfg = res.rows[0]?.workload_config;
    if (!cfg) return DEFAULT_CONFIG;
    return { ...DEFAULT_CONFIG, ...cfg };
  }

  // Fresh peak-week calculation for one membership across Active+Reserved+Proposed layers.
  async computeSnapshot(
    tenantId: string,
    membershipId: string,
    tx: QueryableClient,
    proposed?: { hours: number; dueAt: Date; priority: string } | null,
  ): Promise<WorkloadSnapshot> {
    const cfg = await this.loadConfig(tenantId, tx);
    const activeRes = await tx.query<{
      id: string;
      allocated_hours: string | null;
      logged_hours_total: string;
      progress_pct: number;
      effective_due_at: Date;
      effective_priority: string;
      status: string;
    }>(
      `SELECT ta.id, ta.allocated_hours, ta.logged_hours_total, ta.progress_pct,
              ta.effective_due_at, ta.effective_priority::text AS effective_priority, ta.status::text AS status
         FROM task_assignees ta
        WHERE ta.tenant_id = $1
          AND ta.assignee_membership_id = $2
          AND ta.status IN ('APPROVED','IN_PROGRESS','BLOCKED','IN_REVIEW','CHANGES_REQUESTED',
                            'PENDING_APPROVAL','COUNTER_PROPOSED')`,
      [tenantId, membershipId],
    );

    const today = new Date();
    const weeks = new Map<
      string,
      { capacity: number; activeWeighted: number; reservedWeighted: number; activeCount: number; reservedCount: number }
    >();
    const contract = cfg.default_weekly_hours;

    for (const row of activeRes.rows) {
      const estimated = row.allocated_hours !== null ? Number(row.allocated_hours) : cfg.unestimated_default_hours;
      const logged = Number(row.logged_hours_total);
      const remaining =
        cfg.count_mode === "REMAINING_LOGGED"
          ? Math.max(0, estimated - logged)
          : estimated * (1 - row.progress_pct / 100);
      const isReserved = row.status === "PENDING_APPROVAL" || row.status === "COUNTER_PROPOSED";
      const due = new Date(row.effective_due_at);
      const weight = cfg.priority_weights[row.effective_priority] ?? 1.0;
      const overdueMul = due < today ? cfg.overdue_multiplier : 1.0;

      const weekStart = isoWeekMonday(due);
      const w = weeks.get(weekStart) ?? {
        capacity: contract,
        activeWeighted: 0,
        reservedWeighted: 0,
        activeCount: 0,
        reservedCount: 0,
      };
      const contribution = remaining * weight * overdueMul;
      if (isReserved) {
        w.reservedWeighted += contribution;
        w.reservedCount += 1;
      } else {
        w.activeWeighted += contribution;
        w.activeCount += 1;
      }
      weeks.set(weekStart, w);
    }

    if (proposed && proposed.hours > 0) {
      const weekStart = isoWeekMonday(proposed.dueAt);
      const w = weeks.get(weekStart) ?? {
        capacity: contract,
        activeWeighted: 0,
        reservedWeighted: 0,
        activeCount: 0,
        reservedCount: 0,
      };
      w.reservedWeighted += proposed.hours * (cfg.priority_weights[proposed.priority] ?? 1.0);
      weeks.set(weekStart, w);
    }

    const series: WeeklySeries[] = [];
    let peakPct: number | null = null;
    let peakWeek: string | null = null;
    for (const weekStart of [...weeks.keys()].sort()) {
      const w = weeks.get(weekStart)!;
      const uHrs = w.capacity > 0 ? (w.activeWeighted / w.capacity) * 100 : null;
      const countIdx = Math.min(cfg.task_count_cap * 100, (w.activeCount / cfg.max_concurrent_tasks) * 100);
      const activePct = w.capacity > 0 ? cfg.hours_weight_alpha * (uHrs ?? 0) + (1 - cfg.hours_weight_alpha) * countIdx : null;
      const reservedPct = w.capacity > 0 ? cfg.hours_weight_alpha * (w.reservedWeighted / w.capacity) * 100 : null;
      const totalWeighted = w.activeWeighted + w.reservedWeighted;
      const projectedPct = w.capacity > 0 ? cfg.hours_weight_alpha * (totalWeighted / w.capacity) * 100 + (1 - cfg.hours_weight_alpha) * countIdx : null;
      let status: WeeklySeries["status"] = "OK";
      if (w.capacity <= 0) {
        status = totalWeighted > 0 ? "NO_CAPACITY_OVERLOADED" : "NO_CAPACITY_IDLE";
      }
      series.push({
        period_start: weekStart,
        capacity_hours: w.capacity,
        active_pct: activePct,
        reserved_pct: reservedPct,
        projected_pct: projectedPct,
        status,
      });
      if (projectedPct !== null && (peakPct === null || projectedPct > peakPct)) {
        peakPct = projectedPct;
        peakWeek = weekStart;
      }
    }

    const peakSeries = peakWeek ? series.find((s) => s.period_start === peakWeek) : undefined;
    return {
      membership_id: membershipId,
      peak_week_start: peakWeek,
      peak_week_projected_pct: peakPct,
      band: peakSeries ? bandOf(peakSeries.projected_pct) : "NO_CAPACITY",
      weekly_series: series,
    };
  }
}
