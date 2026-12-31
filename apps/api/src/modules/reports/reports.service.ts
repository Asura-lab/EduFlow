import { Inject, Injectable } from "@nestjs/common";
import { DomainError } from "@eduflow/shared";
import { DB_POOL, type DBPool } from "../../platform/db/db-tokens.js";
import { TenantContextService } from "../../platform/db/tenant-context.service.js";
import { type QueryableClient } from "../../platform/db/transaction.js";

interface AuthenticatedRequestLike {
  user: { sub: string; membershipId: string; tenantId: string; roles: string[] };
}
type JwtPayloadLike = { sub: string; membershipId: string; tenantId: string; roles: string[] };

interface PerformanceInput {
  from: string;
  to: string;
  membershipId: string | null;
  unitId: string | null;
}

// PRD §4: monthly/quarterly report. One row per membership with on-time %,
// original vs current due dates, overdue-open, changes-requested count,
// planned hours, approved hours, pending hours in the period.
// Unit reports count tasks once per task_id, participation via assignees;
// pre-handover work stays with the unit at that time (assigned_unit_id snapshot).
@Injectable()
export class ReportsService {
  constructor(
    @Inject(DB_POOL) private readonly pool: DBPool,
    @Inject(TenantContextService) private readonly tenantContext: TenantContextService,
  ) {}

  async performance(user: JwtPayloadLike, input: PerformanceInput) {
    const req: AuthenticatedRequestLike = { user };
    const { tenantId, membershipId } = req.user;
    const from = new Date(input.from);
    const to = new Date(input.to);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) {
      throw new DomainError("VALIDATION_ERROR", "from < to, зөв огноо оруулна уу.");
    }
    // Default: own report. Team/org scope may pass another membership or unit.
    const targetMembershipId = input.membershipId ?? membershipId;
    if ((input.membershipId && input.membershipId !== membershipId) || input.unitId) {
      await this.assertCanViewOther(req, input);
    }

    return this.tenantContext.runInTenant(tenantId, (c) => this.buildReport(c, tenantId, from, to, targetMembershipId, input.unitId));
  }

  private async assertCanViewOther(req: AuthenticatedRequestLike, input: PerformanceInput): Promise<void> {
    const isTeamViewer = req.user.roles.some((r) => ["MANAGER", "EXECUTIVE", "TENANT_ADMIN", "TENANT_OWNER"].includes(r));
    const isOrgViewer = req.user.roles.some((r) => ["EXECUTIVE", "TENANT_ADMIN", "TENANT_OWNER"].includes(r));
    if (input.unitId && !isOrgViewer) throw new DomainError("FORBIDDEN", "Нэгжийн тайланг эрхлэгч үзнэ.");
    if (!isTeamViewer) throw new DomainError("FORBIDDEN", "Харьяаны тайланг удирдлага үзнэ.");
    // Role alone is not enough: a manager may only view their own reporting subtree,
    // not arbitrary memberships. Executives/admins see the whole tenant.
    if (!isOrgViewer && input.membershipId) {
      const { tenantId, membershipId } = req.user;
      await this.tenantContext.runInTenant(tenantId, async (c) => {
        const { rows } = await c.query(
          `WITH RECURSIVE subtree AS (
             SELECT manager_membership_id AS m FROM reporting_lines
              WHERE tenant_id = $1 AND subordinate_membership_id = $2 AND effective_to IS NULL
             UNION ALL
             SELECT rl.manager_membership_id FROM reporting_lines rl
              JOIN subtree s ON rl.subordinate_membership_id = s.m
              WHERE rl.tenant_id = $1 AND rl.effective_to IS NULL
           )
           SELECT 1 FROM subtree WHERE m = $3 LIMIT 1`,
          [tenantId, input.membershipId, membershipId],
        );
        if (rows.length === 0) {
          throw new DomainError("FORBIDDEN", "Зөвхөн харьяаны ажилтны тайланг үзнэ.");
        }
      });
    }
  }

  private async buildReport(
    c: QueryableClient,
    tenantId: string,
    from: Date,
    to: Date,
    membershipId: string,
    unitId: string | null,
  ) {
    // Per-assignee rows: task + assignee participation + time sources.
    const { rows } = await c.query<Record<string, unknown>>(
      `WITH scope AS (
         SELECT ta.id AS assignee_id, ta.task_id, ta.assignee_membership_id,
                ta.allocated_hours, ta.logged_hours_total, ta.status::text AS assignee_status,
                ta.effective_due_at, ta.completed_at, ta.assigned_unit_id,
                t.task_code, t.title, t.original_due_at, t.original_estimated_hours,
                t.status::text AS task_status,
                (SELECT count(*)::int FROM task_status_history h
                  WHERE h.task_assignee_id = ta.id AND h.to_status = 'CHANGES_REQUESTED') AS changes_requested_count,
                (SELECT COALESCE(sum(l.hours), 0) FROM task_time_logs l
                  WHERE l.task_assignee_id = ta.id AND l.work_date >= $2 AND l.work_date < $3
                    AND l.review_state = 'APPROVED') AS approved_hours,
                (SELECT COALESCE(sum(l.hours), 0) FROM task_time_logs l
                  WHERE l.task_assignee_id = ta.id AND l.work_date >= $2 AND l.work_date < $3
                    AND l.review_state = 'PENDING') AS pending_hours
           FROM task_assignees ta
           JOIN tasks t ON t.tenant_id = ta.tenant_id AND t.id = ta.task_id
          WHERE ta.tenant_id = $1
            AND ta.assignee_membership_id = $4
            AND ($5::uuid IS NULL OR ta.assigned_unit_id = $5)
       )
       SELECT *,
             (completed_at IS NOT NULL AND completed_at <= effective_due_at) AS on_time
         FROM scope
        ORDER BY effective_due_at`,
      [tenantId, from, to, membershipId, unitId],
    );

    const tasks = rows;
    const total = tasks.length;
    const completed = tasks.filter((t) => t.completed_at !== null);
    const onTime = completed.filter((t) => t.on_time === true);
    const overdueOpen = tasks.filter(
      (t) => t.completed_at === null && new Date(String(t.effective_due_at)) < to && !["CANCELLED", "REJECTED"].includes(String(t.task_status)),
    );
    const changesRequested = tasks.reduce((sum, t) => sum + Number(t.changes_requested_count ?? 0), 0);
    const plannedHours = tasks.reduce((sum, t) => sum + Number(t.allocated_hours ?? 0), 0);
    const approvedHours = tasks.reduce((sum, t) => sum + Number(t.approved_hours ?? 0), 0);
    const pendingHours = tasks.reduce((sum, t) => sum + Number(t.pending_hours ?? 0), 0);
    const distinctTasks = new Set(tasks.map((t) => String(t.task_id))).size;

    return {
      data: {
        period: { from: from.toISOString(), to: to.toISOString() },
        membership_id: membershipId,
        unit_id: unitId,
        summary: {
          total_assignments: total,
          distinct_tasks: distinctTasks,
          completed: completed.length,
          on_time: onTime.length,
          on_time_pct: completed.length > 0 ? Number(((onTime.length / completed.length) * 100).toFixed(1)) : null,
          overdue_open: overdueOpen.length,
          changes_requested_total: changesRequested,
          planned_hours: Number(plannedHours.toFixed(2)),
          approved_hours: Number(approvedHours.toFixed(2)),
          pending_hours: Number(pendingHours.toFixed(2)),
        },
        // Per-task traceability: original vs current due date (PRD S07 history).
        tasks: tasks.map((t) => ({
          task_id: t.task_id,
          task_code: t.task_code,
          title: t.title,
          assignee_status: t.assignee_status,
          task_status: t.task_status,
          original_due_at: t.original_due_at,
          current_due_at: t.effective_due_at,
          due_changed: new Date(String(t.original_due_at)).getTime() !== new Date(String(t.effective_due_at)).getTime(),
          original_estimated_hours: t.original_estimated_hours,
          allocated_hours: t.allocated_hours,
          approved_hours: t.approved_hours,
          pending_hours: t.pending_hours,
          completed_at: t.completed_at,
          on_time: t.on_time,
          changes_requested_count: t.changes_requested_count,
        })),
      },
    };
  }
}
