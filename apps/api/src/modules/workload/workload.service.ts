import { Inject, Injectable } from "@nestjs/common";
import { DomainError } from "@eduflow/shared";
import { TenantContextService } from "../../platform/db/tenant-context.service.js";
import type { QueryableClient } from "../../platform/db/transaction.js";
import { WorkloadCalculatorService, type WorkloadSnapshot } from "../approvals/workload-calculator.service.js";
import { AuditService } from "../../common/audit.service.js";
import type {
  UpdateProfileInput,
  CreateBaseDutyInput,
  CreateLeaveInput,
  UpdateLeaveInput,
  CreateCalendarInput,
  CreateHolidayInput,
  CreateIntervalInput,
} from "./workload.schemas.js";

// Workload module (S02, S04, S07): capacity sources + preview / self / member / heatmap views.
// Visibility modes (workload_visibility_mode) are enforced in the DTO here, never in the UI.
@Injectable()
export class WorkloadService {
  constructor(
    @Inject(TenantContextService) private readonly tenantContext: TenantContextService,
    @Inject(WorkloadCalculatorService) private readonly calculator: WorkloadCalculatorService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  // S02 access: self always; managers over their reporting subtree; nobody else.
  private async assertCanManageMembership(
    c: QueryableClient,
    viewerMembershipId: string,
    targetMembershipId: string,
  ): Promise<void> {
    if (viewerMembershipId === targetMembershipId) return;
    const { rows } = await c.query(
      `WITH RECURSIVE subtree AS (
         SELECT manager_membership_id AS m FROM reporting_lines
          WHERE tenant_id = current_setting('app.current_tenant_id')::uuid
            AND subordinate_membership_id = $1 AND effective_to IS NULL
         UNION ALL
         SELECT rl.manager_membership_id FROM reporting_lines rl
          JOIN subtree s ON rl.subordinate_membership_id = s.m
          WHERE rl.tenant_id = current_setting('app.current_tenant_id')::uuid AND rl.effective_to IS NULL
       )
       SELECT 1 FROM subtree WHERE m = $2 LIMIT 1`,
      [targetMembershipId, viewerMembershipId],
    );
    if (rows.length === 0) {
      throw new DomainError("FORBIDDEN", "Зөвхөн өөрийн эсвэл харьяаны ажилтны мэдээллийг засаж болно.");
    }
  }

  // PREVIEW: compute in a rolled-back transaction so the DB is never written.
  async preview(tenantId: string, membershipId: string, proposed: { hours: number; dueAt: string; priority: string }) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const snap = await this.calculator.computeSnapshot(tenantId, membershipId, c, {
        hours: proposed.hours,
        dueAt: new Date(proposed.dueAt),
        priority: proposed.priority,
      });
      return snap;
    });
  }

  async myWeeks(tenantId: string, membershipId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) =>
      this.calculator.computeSnapshot(tenantId, membershipId, c, null),
    );
  }

  // Cross-unit visibility: BAND_ONLY strips pct + series; PERCENT_ONLY strips series; FULL shows all.
  async memberWeeks(tenantId: string, viewerMembershipId: string, targetMembershipId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const snap: WorkloadSnapshot = await this.calculator.computeSnapshot(tenantId, targetMembershipId, c, null);
      if (viewerMembershipId === targetMembershipId) return snap;

      const mode = (await c.query<{ workload_visibility_mode: string }>(
        "SELECT workload_visibility_mode::text AS workload_visibility_mode FROM tenant_settings WHERE tenant_id = $1",
        [tenantId],
      )).rows[0]?.workload_visibility_mode ?? "BAND_ONLY";

      // Same-unit managers always see full detail.
      const sameUnit = await c.query(
        `SELECT 1 FROM position_assignments a
           JOIN position_assignments b ON a.position_id = b.position_id AND a.tenant_id = b.tenant_id
          WHERE a.tenant_id = $1 AND a.membership_id = $2 AND b.membership_id = $3 LIMIT 1`,
        [tenantId, viewerMembershipId, targetMembershipId],
      );
      if (sameUnit.rows.length > 0) return snap;

      if (mode === "BAND_ONLY") {
        return { membership_id: snap.membership_id, band: snap.band };
      }
      if (mode === "PERCENT_ONLY") {
        return { membership_id: snap.membership_id, band: snap.band, peak_week_projected_pct: snap.peak_week_projected_pct };
      }
      return snap;
    });
  }

  // Heatmap: unit members x recent weeks (simple grid from snapshots).
  // SR-08: pct columns stripped for non-org viewers when mode hides them; band always visible.
  async heatmap(tenantId: string, viewerMembershipId: string, unitId: string | null, weeks = 6, isOrgViewer = false) {
    void viewerMembershipId;
    const clamped = Math.min(52, Math.max(1, Math.floor(Number(weeks)) || 6));
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      let mode = "FULL";
      if (!isOrgViewer) {
        mode = (await c.query<{ workload_visibility_mode: string }>(
          "SELECT workload_visibility_mode::text AS workload_visibility_mode FROM tenant_settings WHERE tenant_id = $1",
          [tenantId],
        )).rows[0]?.workload_visibility_mode ?? "BAND_ONLY";
      }
      const pctCols = mode === "BAND_ONLY"
        ? "NULL::numeric AS active_pct, NULL::numeric AS reserved_pct"
        : "ws.active_pct, ws.reserved_pct";
      const { rows } = await c.query(
        `SELECT ws.membership_id, tm.display_name, ws.period_start, ${pctCols}, ws.band::text AS band
           FROM workload_snapshots ws
           JOIN tenant_memberships tm ON tm.id = ws.membership_id AND tm.tenant_id = ws.tenant_id
          WHERE ws.period_start >= CURRENT_DATE - ($1::int * 7)
          ORDER BY tm.display_name, ws.period_start`,
        [clamped],
      );
      void unitId;
      return rows;
    });
  }

  // ---- S02: capacity sources (api-specification.md §2.7) ----

  async getProfile(tenantId: string, viewerMembershipId: string, membershipId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      await this.assertCanManageMembership(c, viewerMembershipId, membershipId);
      const { rows } = await c.query(
        `SELECT p.membership_id, p.calendar_id, p.weekly_contract_hours::text AS weekly_contract_hours,
                p.max_concurrent_tasks, p.updated_at,
                cal.name AS calendar_name
           FROM employee_work_profiles p
           LEFT JOIN work_calendars cal ON cal.tenant_id = p.tenant_id AND cal.id = p.calendar_id
          WHERE p.tenant_id = $1 AND p.membership_id = $2`,
        [tenantId, membershipId],
      );
      if (rows.length === 0) throw new DomainError("NOT_FOUND", "Ажлын профайл олдсонгүй.");
      return rows[0];
    });
  }

  async updateProfile(tenantId: string, viewerMembershipId: string, membershipId: string, input: UpdateProfileInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      await this.assertCanManageMembership(c, viewerMembershipId, membershipId);
      if (input.calendar_id) {
        const cal = await c.query(
          "SELECT 1 FROM work_calendars WHERE tenant_id = $1 AND id = $2",
          [tenantId, input.calendar_id],
        );
        if (cal.rows.length === 0) throw new DomainError("VALIDATION_ERROR", "Хуваарь олдсонгүй.");
      }
      // calendar_id is NOT NULL: fall back to the tenant default calendar.
      let calendarId = input.calendar_id ?? null;
      if (!calendarId) {
        const existing = await c.query(
          "SELECT calendar_id FROM employee_work_profiles WHERE tenant_id = $1 AND membership_id = $2",
          [tenantId, membershipId],
        );
        calendarId = existing.rows[0]?.calendar_id ?? null;
      }
      if (!calendarId) {
        const def = await c.query(
          "SELECT id FROM work_calendars WHERE tenant_id = $1 ORDER BY is_default DESC, name LIMIT 1",
          [tenantId],
        );
        calendarId = def.rows[0]?.id ?? null;
      }
      if (!calendarId) {
        throw new DomainError("DATA_INCOMPLETE", "Ажлын хуваарь бүртгэгдээгүй тул профайл үүсгэх боломжгүй.");
      }
      const { rows } = await c.query(
        `INSERT INTO employee_work_profiles (tenant_id, membership_id, calendar_id, weekly_contract_hours, max_concurrent_tasks)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (tenant_id, membership_id) DO UPDATE SET
           calendar_id = EXCLUDED.calendar_id,
           weekly_contract_hours = COALESCE(EXCLUDED.weekly_contract_hours, employee_work_profiles.weekly_contract_hours),
           max_concurrent_tasks = EXCLUDED.max_concurrent_tasks,
           updated_at = now()
         RETURNING membership_id, calendar_id, weekly_contract_hours::text AS weekly_contract_hours,
                   max_concurrent_tasks, updated_at`,
        [tenantId, membershipId, calendarId, input.weekly_contract_hours ?? null, input.max_concurrent_tasks ?? null],
      );
      return rows[0];
    });
  }

  async listBaseDuties(tenantId: string, viewerMembershipId: string, membershipId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      await this.assertCanManageMembership(c, viewerMembershipId, membershipId);
      const { rows } = await c.query(
        `SELECT id, membership_id, title, duty_type, hours_per_week::text AS hours_per_week,
                effective_from::text AS effective_from, effective_to::text AS effective_to, notes
           FROM employee_base_duties
          WHERE tenant_id = $1 AND membership_id = $2
          ORDER BY effective_from DESC, title`,
        [tenantId, membershipId],
      );
      return rows;
    });
  }

  async createBaseDuty(tenantId: string, viewerMembershipId: string, input: CreateBaseDutyInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      await this.assertCanManageMembership(c, viewerMembershipId, input.membership_id);
      if (input.effective_to && input.effective_to < input.effective_from) {
        throw new DomainError("VALIDATION_ERROR", "Дуусах огноо эхлэхээс өмнө байж болохгүй.");
      }
      const { rows } = await c.query(
        `INSERT INTO employee_base_duties (id, tenant_id, membership_id, title, duty_type, hours_per_week, effective_from, effective_to, notes)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, membership_id, title, duty_type, hours_per_week::text AS hours_per_week,
                   effective_from::text AS effective_from, effective_to::text AS effective_to, notes`,
        [tenantId, input.membership_id, input.title, input.duty_type, input.hours_per_week, input.effective_from, input.effective_to ?? null, input.notes ?? null],
      );
      await this.audit.recordFromContext(c, {
        tenantId,
        action: "workload.base_duty_created",
        entityType: "employee_base_duty",
        entityId: rows[0].id,
        after: { membership_id: input.membership_id, title: input.title, hours_per_week: input.hours_per_week },
      });
      return rows[0];
    });
  }

  async deleteBaseDuty(tenantId: string, viewerMembershipId: string, dutyId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const existing = await c.query(
        "SELECT membership_id FROM employee_base_duties WHERE tenant_id = $1 AND id = $2",
        [tenantId, dutyId],
      );
      if (existing.rows.length === 0) throw new DomainError("NOT_FOUND", "Суурь үүрэг олдсонгүй.");
      await this.assertCanManageMembership(c, viewerMembershipId, existing.rows[0].membership_id);
      await c.query("DELETE FROM employee_base_duties WHERE tenant_id = $1 AND id = $2", [tenantId, dutyId]);
      await this.audit.recordFromContext(c, {
        tenantId,
        action: "workload.base_duty_deleted",
        entityType: "employee_base_duty",
        entityId: dutyId,
        before: { membership_id: existing.rows[0].membership_id },
      });
      return { deleted: true };
    });
  }

  async listLeaves(tenantId: string, viewerMembershipId: string, membershipId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      await this.assertCanManageMembership(c, viewerMembershipId, membershipId);
      const { rows } = await c.query(
        `SELECT id, membership_id, leave_type, start_date::text AS start_date, end_date::text AS end_date,
                hours_per_day::text AS hours_per_day, status::text AS status, approved_by, note
           FROM employee_leaves
          WHERE tenant_id = $1 AND membership_id = $2
          ORDER BY start_date DESC`,
        [tenantId, membershipId],
      );
      return rows;
    });
  }

  async createLeave(tenantId: string, viewerMembershipId: string, input: CreateLeaveInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      await this.assertCanManageMembership(c, viewerMembershipId, input.membership_id);
      if (input.end_date < input.start_date) {
        throw new DomainError("VALIDATION_ERROR", "Дуусах огноо эхлэхээс өмнө байж болохгүй.");
      }
      // Self-created leaves start PENDING; a manager over the target creates them APPROVED.
      const selfCreated = viewerMembershipId === input.membership_id;
      const status = selfCreated ? "PENDING" : "APPROVED";
      const approver = selfCreated ? null : viewerMembershipId;
      const { rows } = await c.query(
        `INSERT INTO employee_leaves (id, tenant_id, membership_id, leave_type, start_date, end_date, hours_per_day, status, approved_by, note)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7::leave_status, $8, $9)
         RETURNING id, membership_id, leave_type, start_date::text AS start_date, end_date::text AS end_date,
                   hours_per_day::text AS hours_per_day, status::text AS status, approved_by, note`,
        [tenantId, input.membership_id, input.leave_type, input.start_date, input.end_date, input.hours_per_day ?? null, status, approver, input.note ?? null],
      );
      await this.audit.recordFromContext(c, {
        tenantId,
        action: "workload.leave_created",
        entityType: "employee_leave",
        entityId: rows[0].id,
        after: { membership_id: input.membership_id, leave_type: input.leave_type, start_date: input.start_date, end_date: input.end_date, status },
      });
      return rows[0];
    });
  }

  async updateLeave(tenantId: string, viewerMembershipId: string, leaveId: string, input: UpdateLeaveInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      // Only leave:approve holders reach here (controller gate); still scope-check tenant row.
      const existing = await c.query(
        "SELECT membership_id, status::text AS status FROM employee_leaves WHERE tenant_id = $1 AND id = $2",
        [tenantId, leaveId],
      );
      if (existing.rows.length === 0) throw new DomainError("NOT_FOUND", "Чөлөө олдсонгүй.");
      if (input.status !== "APPROVED" && input.status !== "REJECTED") {
        throw new DomainError("VALIDATION_ERROR", "Зөвхөн APPROVED, REJECTED шийдвэр энд өгнө.");
      }
      const { rows } = await c.query(
        `UPDATE employee_leaves SET status = $3::leave_status, approved_by = $4
          WHERE tenant_id = $1 AND id = $2
         RETURNING id, membership_id, leave_type, start_date::text AS start_date, end_date::text AS end_date,
                   hours_per_day::text AS hours_per_day, status::text AS status, approved_by, note`,
        [tenantId, leaveId, input.status, viewerMembershipId],
      );
      await this.audit.recordFromContext(c, {
        tenantId,
        action: input.status === "APPROVED" ? "workload.leave_approved" : "workload.leave_rejected",
        entityType: "employee_leave",
        entityId: leaveId,
        before: { status: existing.rows[0].status },
        after: { status: input.status },
      });
      return rows[0];
    });
  }

  async listCalendars(tenantId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const { rows } = await c.query(
        `SELECT id, name, workdays_mask, work_start_time::text AS work_start_time, work_end_time::text AS work_end_time,
                hours_per_day::text AS hours_per_day, is_default
           FROM work_calendars WHERE tenant_id = $1 ORDER BY is_default DESC, name`,
        [tenantId],
      );
      return rows;
    });
  }

  async createCalendar(tenantId: string, input: CreateCalendarInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      if (input.is_default) {
        await c.query("UPDATE work_calendars SET is_default = false WHERE tenant_id = $1", [tenantId]);
      }
      const { rows } = await c.query(
        `INSERT INTO work_calendars (id, tenant_id, name, workdays_mask, work_start_time, work_end_time, hours_per_day, is_default)
         VALUES (gen_random_uuid(), $1, $2, $3, $4::time, $5::time, $6, $7)
         RETURNING id, name, workdays_mask, work_start_time::text AS work_start_time, work_end_time::text AS work_end_time,
                   hours_per_day::text AS hours_per_day, is_default`,
        [tenantId, input.name, input.workdays_mask, input.work_start_time, input.work_end_time, input.hours_per_day, input.is_default],
      );
      return rows[0];
    });
  }

  async createHoliday(tenantId: string, calendarId: string, input: CreateHolidayInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const cal = await c.query(
        "SELECT 1 FROM work_calendars WHERE tenant_id = $1 AND id = $2",
        [tenantId, calendarId],
      );
      if (cal.rows.length === 0) throw new DomainError("NOT_FOUND", "Хуваарь олдсонгүй.");
      const { rows } = await c.query(
        `INSERT INTO calendar_holidays (id, tenant_id, calendar_id, holiday_date, name, hours_off)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5)
         ON CONFLICT (calendar_id, holiday_date) DO UPDATE SET name = EXCLUDED.name, hours_off = EXCLUDED.hours_off
         RETURNING id, calendar_id, holiday_date::text AS holiday_date, name, hours_off::text AS hours_off`,
        [tenantId, calendarId, input.holiday_date, input.name, input.hours_off],
      );
      return rows[0];
    });
  }

  async createInterval(tenantId: string, viewerMembershipId: string, input: CreateIntervalInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      await this.assertCanManageMembership(c, viewerMembershipId, input.membership_id);
      if (new Date(input.ends_at) <= new Date(input.starts_at)) {
        throw new DomainError("VALIDATION_ERROR", "Дуусах цаг эхлэхээс хойш байна.");
      }
      const { rows } = await c.query(
        `INSERT INTO work_intervals (id, tenant_id, membership_id, kind, starts_at, ends_at, source_ref)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)
         RETURNING id, membership_id, kind::text AS kind, starts_at, ends_at, source_ref, confirmed_by, confirmed_at`,
        [tenantId, input.membership_id, input.kind, input.starts_at, input.ends_at, input.source_ref],
      );
      await this.audit.recordFromContext(c, {
        tenantId,
        action: "workload.interval_created",
        entityType: "work_interval",
        entityId: rows[0].id,
        after: { membership_id: input.membership_id, kind: input.kind, starts_at: input.starts_at, ends_at: input.ends_at },
      });
      return rows[0];
    });
  }

  async confirmInterval(tenantId: string, viewerMembershipId: string, intervalId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const existing = await c.query(
        "SELECT membership_id, confirmed_at FROM work_intervals WHERE tenant_id = $1 AND id = $2",
        [tenantId, intervalId],
      );
      if (existing.rows.length === 0) throw new DomainError("NOT_FOUND", "Интервал олдсонгүй.");
      if (existing.rows[0].confirmed_at) {
        throw new DomainError("INVALID_STATE_TRANSITION", "Интервал аль хэдийн батлагдсан.");
      }
      await this.assertCanManageMembership(c, viewerMembershipId, existing.rows[0].membership_id);
      const { rows } = await c.query(
        `UPDATE work_intervals SET confirmed_by = $3, confirmed_at = now()
          WHERE tenant_id = $1 AND id = $2 AND confirmed_at IS NULL
         RETURNING id, membership_id, kind::text AS kind, starts_at, ends_at, source_ref, confirmed_by, confirmed_at`,
        [tenantId, intervalId, viewerMembershipId],
      );
      await this.audit.recordFromContext(c, {
        tenantId,
        action: "workload.interval_confirmed",
        entityType: "work_interval",
        entityId: intervalId,
      });
      return rows[0];
    });
  }
}
