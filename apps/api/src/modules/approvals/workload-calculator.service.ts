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

  // Net weekly capacity: contract hours minus base duties, approved leaves and holidays
  // overlapping the week (workload-calculation-engine.md §5 step 1, §8 leave/duty rules).
  // TC-WRK-04: on a day covered by both a leave and a base duty, subtract once (max).
  private async netCapacity(
    tenantId: string,
    membershipId: string,
    tx: QueryableClient,
    weekStart: string,
  ): Promise<number> {
    const profileRes = await tx.query<{ weekly_contract_hours: string; calendar_id: string }>(
      "SELECT weekly_contract_hours::text AS weekly_contract_hours, calendar_id FROM employee_work_profiles WHERE tenant_id = $1 AND membership_id = $2",
      [tenantId, membershipId],
    );
    const profile = profileRes.rows[0];
    const contract = profile ? Number(profile.weekly_contract_hours) : 40.0;
    const weekEnd = new Date(`${weekStart}T00:00:00.000Z`);
    weekEnd.setUTCDate(weekEnd.getUTCDate() + 7);

    // Calendar: profile's calendar, else the tenant default (mask + per-day hours + holidays).
    let calendarId = profile?.calendar_id ?? null;
    if (!calendarId) {
      const def = await tx.query<{ id: string }>(
        "SELECT id FROM work_calendars WHERE tenant_id = $1 ORDER BY is_default DESC, name LIMIT 1",
        [tenantId],
      );
      calendarId = def.rows[0]?.id ?? null;
    }
    let workdaysMask = 31; // Mon-Fri by default
    let holidayHours = new Map<string, number>();
    if (calendarId) {
      const cal = await tx.query<{ workdays_mask: number; hours_per_day: string }>(
        "SELECT workdays_mask, hours_per_day::text AS hours_per_day FROM work_calendars WHERE tenant_id = $1 AND id = $2",
        [tenantId, calendarId],
      );
      if (cal.rows[0]) {
        workdaysMask = cal.rows[0].workdays_mask;
        const hol = await tx.query<{ holiday_date: string; hours_off: string }>(
          "SELECT holiday_date::text AS holiday_date, hours_off::text AS hours_off FROM calendar_holidays WHERE tenant_id = $1 AND calendar_id = $2 AND holiday_date >= $3::date AND holiday_date < $4::date",
          [tenantId, calendarId, weekStart, weekEnd.toISOString().slice(0, 10)],
        );
        for (const h of hol.rows) holidayHours.set(h.holiday_date, Number(h.hours_off));
      }
    }
    const isWorkday = (dateStr: string): boolean => {
      const d = new Date(`${dateStr}T00:00:00.000Z`);
      const dow = d.getUTCDay(); // 0=Sun..6=Sat
      const bit = dow === 0 ? 64 : 1 << (dow - 1);
      return (workdaysMask & bit) !== 0;
    };

    // Base duties: weekly hours spread over the week's working days.
    const dutiesRes = await tx.query<{ hours_per_week: string; effective_from: string; effective_to: string | null }>(
      `SELECT hours_per_week::text AS hours_per_week, effective_from::text AS effective_from, effective_to::text AS effective_to
         FROM employee_base_duties
        WHERE tenant_id = $1 AND membership_id = $2
          AND effective_from < $3::date AND COALESCE(effective_to, 'infinity'::date) >= $4::date`,
      [tenantId, membershipId, weekEnd.toISOString().slice(0, 10), weekStart],
    );
    const dutyPerWeek = dutiesRes.rows.reduce((sum, d) => sum + Number(d.hours_per_week), 0);
    let workdayCount = 0;
    for (let i = 0; i < 7; i++) {
      const day = new Date(`${weekStart}T00:00:00.000Z`);
      day.setUTCDate(day.getUTCDate() + i);
      if (isWorkday(day.toISOString().slice(0, 10))) workdayCount += 1;
    }
    const dutyPerDay = workdayCount > 0 ? dutyPerWeek / workdayCount : 0;

    // Day-by-day deduction: max(duty, leave, holiday) per working day, never double-counted.
    const leavesRes = await tx.query<{ hours_per_day: string | null; start_date: string; end_date: string }>(
      `SELECT hours_per_day::text AS hours_per_day, start_date::text AS start_date, end_date::text AS end_date
         FROM employee_leaves
        WHERE tenant_id = $1 AND membership_id = $2 AND status = 'APPROVED'
          AND start_date < $3::date AND end_date >= $4::date`,
      [tenantId, membershipId, weekEnd.toISOString().slice(0, 10), weekStart],
    );
    let deduction = 0;
    for (let i = 0; i < 7; i++) {
      const day = new Date(`${weekStart}T00:00:00.000Z`);
      day.setUTCDate(day.getUTCDate() + i);
      const dayStr = day.toISOString().slice(0, 10);
      if (!isWorkday(dayStr)) continue;
      const leaveHours = leavesRes.rows
        .filter((l) => l.start_date <= dayStr && l.end_date >= dayStr)
        .reduce((max, l) => Math.max(max, l.hours_per_day !== null ? Number(l.hours_per_day) : 8.0), 0);
      const holiday = holidayHours.get(dayStr) ?? 0;
      deduction += Math.max(dutyPerDay, leaveHours, holiday);
    }
    return Math.max(0, contract - deduction);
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
      {
        capacity: number;
        activeWeighted: number;
        reservedWeighted: number;
        proposedWeighted: number;
        activeCount: number;
        reservedCount: number;
        proposedCount: number;
      }
    >();

    const capacityFor = async (weekStart: string): Promise<number> => {
      const cached = weeks.get(weekStart);
      if (cached) return cached.capacity;
      const c = await this.netCapacity(tenantId, membershipId, tx, weekStart);
      weeks.set(weekStart, {
        capacity: c, activeWeighted: 0, reservedWeighted: 0, proposedWeighted: 0,
        activeCount: 0, reservedCount: 0, proposedCount: 0,
      });
      return c;
    };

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
      // IN_REVIEW tasks count at 0.2x weight (workload-calculation-engine.md §4 Active layer)
      const reviewMul = row.status === "IN_REVIEW" ? 0.2 : 1.0;

      const weekStart = isoWeekMonday(due);
      await capacityFor(weekStart);
      const w = weeks.get(weekStart)!;
      const contribution = remaining * weight * overdueMul * reviewMul;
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
      await capacityFor(weekStart);
      const w = weeks.get(weekStart)!;
      w.proposedWeighted += proposed.hours * (cfg.priority_weights[proposed.priority] ?? 1.0);
      w.proposedCount += 1;
    }

    const series: WeeklySeries[] = [];
    let peakPct: number | null = null;
    let peakWeek: string | null = null;
    for (const weekStart of [...weeks.keys()].sort()) {
      const w = weeks.get(weekStart)!;
      // Count index covers ALL layers: active + reserved + proposed (doc §6: 3/8 → 4/8 → 5/8)
      const countIdxAll = Math.min(
        cfg.task_count_cap * 100,
        ((w.activeCount + w.reservedCount + w.proposedCount) / cfg.max_concurrent_tasks) * 100,
      );
      const countIdxActive = Math.min(cfg.task_count_cap * 100, (w.activeCount / cfg.max_concurrent_tasks) * 100);
      const countIdxReserved = Math.min(cfg.task_count_cap * 100, (w.reservedCount / cfg.max_concurrent_tasks) * 100);
      const uHrs = w.capacity > 0 ? (w.activeWeighted / w.capacity) * 100 : null;
      const activePct = w.capacity > 0 ? cfg.hours_weight_alpha * (uHrs ?? 0) + (1 - cfg.hours_weight_alpha) * countIdxActive : null;
      // reserved_pct: reserved layer only (doc: "+18.1%" = D 4h pending); proposed shown separately
      const reservedPct = w.capacity > 0
        ? cfg.hours_weight_alpha * (w.reservedWeighted / w.capacity) * 100 + (1 - cfg.hours_weight_alpha) * countIdxReserved
        : null;
      const totalWeighted = w.activeWeighted + w.reservedWeighted + w.proposedWeighted;
      const projectedPct = w.capacity > 0 ? cfg.hours_weight_alpha * (totalWeighted / w.capacity) * 100 + (1 - cfg.hours_weight_alpha) * countIdxAll : null;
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
