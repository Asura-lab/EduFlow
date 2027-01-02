import { Inject, Injectable } from "@nestjs/common";
import { DomainError } from "@eduflow/shared";
import { DB_POOL, type DBPool } from "../../platform/db/db-tokens.js";
import { TenantContextService } from "../../platform/db/tenant-context.service.js";
import { WorkloadCalculatorService } from "../approvals/workload-calculator.service.js";
import { AuditService } from "../../common/audit.service.js";
import type { CreateTaskInput, TimeLogInput, ProgressInput, ReviewInput, UpdateTaskInput } from "./task.schemas.js";
import type { HandoverInput } from "./handover.schemas.js";

// Tasks module (S03-S06): create, submit -> approval gate, SR-14 concealment,
// time logs, progress, review. Status rollup: worst assignee -> target -> task.
@Injectable()
export class TasksService {
  constructor(
    @Inject(DB_POOL) private readonly pool: DBPool,
    @Inject(TenantContextService) private readonly tenantContext: TenantContextService,
    @Inject(WorkloadCalculatorService) private readonly workloadCalculator: WorkloadCalculatorService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async create(tenantId: string, requesterMembershipId: string, input: CreateTaskInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      // DIRECTIVE flows downward only (approval-policy-engine §1)
      if (input.assignment_kind === "DIRECTIVE") {
        for (const t of input.targets) {
          if (t.target_type !== "PERSON" && t.target_type !== "ORG_UNIT") {
            throw new DomainError("DIRECTIVE_DOWNWARD_ONLY", "Тушаал зөвхөн хүн эсвэл доош нэгжид өгнө.");
          }
        }
      }

      const year = new Date().getFullYear();
      const seq = await c.query(
        "SELECT count(*)::int AS n FROM tasks WHERE tenant_id = $1 AND task_code LIKE $2",
        [tenantId, `TSK-${year}-%`],
      );
      const taskCode = `TSK-${year}-${String(seq.rows[0].n + 1).padStart(4, "0")}`;

      const { rows } = await c.query(
        `INSERT INTO tasks
           (id, tenant_id, task_code, title, description, category_id, requester_membership_id,
            assignment_kind, directive_ref_no, priority, status, start_at, due_at, original_due_at,
            original_estimated_hours, estimated_hours, estimate_basis, expected_result, is_private)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12, $13, $13, $14, $15, $16)
         RETURNING *`,
        [
          tenantId, taskCode, input.title, input.description ?? null, input.category_id ?? null,
          requesterMembershipId, input.assignment_kind, input.directive_ref_no ?? null,
          input.priority, input.mode === "SUBMIT" ? "PENDING_APPROVAL" : "DRAFT",
          input.start_at ?? null, input.due_at, input.estimated_hours ?? null,
          input.estimate_basis ?? null, input.expected_result ?? null, input.is_private,
        ],
      );
      const task = rows[0];

      for (const t of input.targets) {
        await c.query(
          `INSERT INTO task_targets
             (id, tenant_id, task_id, target_type, target_membership_id, target_org_unit_id, target_working_group_id,
              requested_hours, effective_due_at, effective_priority, status)
           VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            tenantId, task.id, t.target_type, t.membership_id ?? null, t.org_unit_id ?? null, t.working_group_id ?? null,
            t.requested_hours ?? null, input.due_at, input.priority,
            input.mode === "SUBMIT" ? "PENDING_APPROVAL" : "DRAFT",
          ],
        );
      }

      for (const item of input.checklists) {
        await c.query(
          "INSERT INTO task_checklists (id, tenant_id, task_id, title) VALUES (gen_random_uuid(), $1, $2, $3)",
          [tenantId, task.id, item.title],
        );
      }

      if (input.mode === "SUBMIT") {
        // Per-target approval: each target gets its own approval_request + first step
        // (api-spec §3.1 response: targets[].approval_request). ORG_UNIT routes to that
        // unit's head; PERSON routes to the requester's direct manager (TC-TGT-01/04).
        // SR-14: no task_assignees rows, no notifications until approval.
        const targets = (await c.query<{
          id: string;
          target_type: string;
          target_membership_id: string | null;
          target_org_unit_id: string | null;
          target_working_group_id: string | null;
          head_membership_id: string | null;
          chair_id: string | null;
        }>(
          `SELECT tt.id, tt.target_type::text AS target_type, tt.target_membership_id, tt.target_org_unit_id,
                  tt.target_working_group_id,
                  (SELECT pa.membership_id FROM position_assignments pa
                     JOIN positions p ON p.id = pa.position_id AND p.tenant_id = pa.tenant_id
                    WHERE p.tenant_id = tt.tenant_id AND p.org_unit_id = tt.target_org_unit_id
                      AND p.is_managerial = true AND pa.effective_to IS NULL
                    ORDER BY pa.is_primary DESC LIMIT 1) AS head_membership_id,
                  (SELECT wg.chair_id FROM working_groups wg
                    WHERE wg.tenant_id = tt.tenant_id AND wg.id = tt.target_working_group_id) AS chair_id
             FROM task_targets tt WHERE tt.tenant_id = $1 AND tt.task_id = $2`,
          [tenantId, task.id],
        )).rows;
        const policyVersion = (await c.query(
          "SELECT active_version_id FROM approval_policies WHERE tenant_id = $1 AND is_default = true LIMIT 1",
          [tenantId],
        )).rows[0]?.active_version_id;
        if (!policyVersion) throw new DomainError("DATA_INCOMPLETE", "Идэвхтэй батлах журам байхгүй.");

        for (const tt of targets) {
          const isUnit = tt.target_type === "ORG_UNIT" && tt.head_membership_id;
          const isGroup = tt.target_type === "WORKING_GROUP" && tt.chair_id;
          const manager = isUnit
            ? tt.head_membership_id!
            : isGroup
              ? tt.chair_id!
              : await this.resolveRequesterManager(c, tenantId, requesterMembershipId);
          // Snapshot at submit: target member's current workload (api-spec §2.5 submit).
          const snapshot = tt.target_membership_id
            ? await this.workloadCalculator.computeSnapshot(tenantId, tt.target_membership_id, c, null)
            : null;
          const req = await c.query<{ id: string }>(
            `INSERT INTO approval_requests
               (id, tenant_id, task_target_id, subject_kind, policy_version_id, matched_rule_code, decision_mode,
                status, submitted_by, workload_snapshot_on_submit)
             VALUES (gen_random_uuid(), $1, $2, 'TASK', $3, $4, 'REQUIRE_APPROVAL', 'PENDING', $5, $6::jsonb)
             RETURNING id`,
            [
              tenantId,
              tt.id,
              policyVersion,
              isUnit ? "UNIT_HEAD_TARGET" : isGroup ? "GROUP_CHAIR_TARGET" : "DIRECT_MANAGER_DEFAULT",
              requesterMembershipId,
              JSON.stringify(snapshot ?? {}),
            ],
          );
          const requestId = req.rows[0]!.id;
          await c.query(
            `INSERT INTO approval_steps
               (id, tenant_id, approval_request_id, step_order, approver_strategy, approver_membership_id, allowed_actions, status)
             VALUES (gen_random_uuid(), $1, $2, 1, $3, $4, $5::jsonb, 'PENDING')`,
            [
              tenantId,
              requestId,
              isUnit ? "UNIT_HEAD" : isGroup ? "GROUP_CHAIR" : "DIRECT_MANAGER",
              manager,
              JSON.stringify(["APPROVE", "REJECT", "DELEGATE", "COUNTER_PROPOSE"]),
            ],
          );
        }
      }

      await this.audit.recordFromContext(c, {
        tenantId,
        action: "task.created",
        entityType: "task",
        entityId: task.id,
        after: { task_code: task.task_code, title: task.title, status: task.status, targets: input.targets.length },
      });
      return task;
    });
  }

  // DRAFT -> SUBMIT (api-spec §2.5 POST /tasks/:id/submit, Idempotency-Key).
  async submitTask(tenantId: string, requesterMembershipId: string, taskId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const { rows } = await c.query(
        "SELECT id, status::text AS status, requester_membership_id FROM tasks WHERE tenant_id = $1 AND id = $2 FOR UPDATE",
        [tenantId, taskId],
      );
      const task = rows[0];
      if (!task) throw new DomainError("NOT_FOUND", "Даалгавар олдсонгүй.");
      if (task.requester_membership_id !== requesterMembershipId) {
        throw new DomainError("FORBIDDEN", "Зөвхөн захиалагч ноорогоо илгээнэ.");
      }
      if (task.status !== "DRAFT") {
        throw new DomainError("INVALID_STATE_TRANSITION", "Зөвхөн ноорог даалгавар илгээнэ.", { status: task.status });
      }

      const policyVersion = (await c.query(
        "SELECT active_version_id FROM approval_policies WHERE tenant_id = $1 AND is_default = true LIMIT 1",
        [tenantId],
      )).rows[0]?.active_version_id;
      if (!policyVersion) throw new DomainError("DATA_INCOMPLETE", "Идэвхтэй батлах журам байхгүй.");

      const targets = (await c.query<{
        id: string;
        target_type: string;
        target_membership_id: string | null;
        target_org_unit_id: string | null;
        target_working_group_id: string | null;
        head_membership_id: string | null;
        chair_id: string | null;
      }>(
        `SELECT tt.id, tt.target_type::text AS target_type, tt.target_membership_id, tt.target_org_unit_id,
                tt.target_working_group_id,
                (SELECT pa.membership_id FROM position_assignments pa
                   JOIN positions p ON p.id = pa.position_id AND p.tenant_id = pa.tenant_id
                  WHERE p.tenant_id = tt.tenant_id AND p.org_unit_id = tt.target_org_unit_id
                    AND p.is_managerial = true AND pa.effective_to IS NULL
                  ORDER BY pa.is_primary DESC LIMIT 1) AS head_membership_id,
                (SELECT wg.chair_id FROM working_groups wg
                  WHERE wg.tenant_id = tt.tenant_id AND wg.id = tt.target_working_group_id) AS chair_id
           FROM task_targets tt WHERE tt.tenant_id = $1 AND tt.task_id = $2`,
        [tenantId, taskId],
      )).rows;
      if (targets.length === 0) throw new DomainError("DATA_INCOMPLETE", "Даалгаврын зорилт байхгүй.");

      await c.query(
        "UPDATE tasks SET status = 'PENDING_APPROVAL', version = version + 1 WHERE tenant_id = $1 AND id = $2",
        [tenantId, taskId],
      );
      await c.query(
        "UPDATE task_targets SET status = 'PENDING_APPROVAL', version = version + 1 WHERE tenant_id = $1 AND task_id = $2",
        [tenantId, taskId],
      );

      // Same per-target routing as create(): ORG_UNIT -> unit head, WORKING_GROUP -> chair,
      // PERSON -> requester's direct manager.
      let requestId = "";
      for (const tt of targets) {
        const isUnit = tt.target_type === "ORG_UNIT" && tt.head_membership_id;
        const isGroup = tt.target_type === "WORKING_GROUP" && tt.chair_id;
        const manager = isUnit
          ? tt.head_membership_id!
          : isGroup
            ? tt.chair_id!
            : await this.resolveRequesterManager(c, tenantId, requesterMembershipId);
        const snapshot = tt.target_membership_id
          ? await this.workloadCalculator.computeSnapshot(tenantId, tt.target_membership_id, c, null)
          : null;
        const req = await c.query<{ id: string }>(
          `INSERT INTO approval_requests
             (id, tenant_id, task_target_id, subject_kind, policy_version_id, matched_rule_code, decision_mode,
              status, submitted_by, workload_snapshot_on_submit)
           VALUES (gen_random_uuid(), $1, $2, 'TASK', $3, $4, 'REQUIRE_APPROVAL', 'PENDING', $5, $6::jsonb)
           RETURNING id`,
          [
            tenantId,
            tt.id,
            policyVersion,
            isUnit ? "UNIT_HEAD_TARGET" : isGroup ? "GROUP_CHAIR_TARGET" : "DIRECT_MANAGER_DEFAULT",
            requesterMembershipId,
            JSON.stringify(snapshot ?? {}),
          ],
        );
        requestId = req.rows[0]?.id ?? "";
        await c.query(
          `INSERT INTO approval_steps
             (id, tenant_id, approval_request_id, step_order, approver_strategy, approver_membership_id, allowed_actions, status)
           VALUES (gen_random_uuid(), $1, $2, 1, $3, $4, $5::jsonb, 'PENDING')`,
          [
            tenantId,
            requestId,
            isUnit ? "UNIT_HEAD" : isGroup ? "GROUP_CHAIR" : "DIRECT_MANAGER",
            manager,
            JSON.stringify(["APPROVE", "REJECT", "DELEGATE", "COUNTER_PROPOSE"]),
          ],
        );
      }
      await this.audit.recordFromContext(c, {
        tenantId,
        action: "task.submitted",
        entityType: "task",
        entityId: taskId,
        after: { approval_request_id: requestId },
      });
      return { id: taskId, status: "PENDING_APPROVAL", approval_request_id: requestId };
    });
  }

  // PATCH /tasks/:id (api-spec §2.5): title/description/checklists; due/hours re-check policy later.
  async update(tenantId: string, membershipId: string, taskId: string, input: UpdateTaskInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const { rows } = await c.query(
        "SELECT id, requester_membership_id, status::text AS status, version FROM tasks WHERE tenant_id = $1 AND id = $2 FOR UPDATE",
        [tenantId, taskId],
      );
      const task = rows[0];
      if (!task) throw new DomainError("NOT_FOUND", "Даалгавар олдсонгүй.");
      if (task.requester_membership_id !== membershipId) {
        throw new DomainError("FORBIDDEN", "Зөвхөн захиалагч засана.");
      }
      if (!["DRAFT", "PENDING_APPROVAL", "APPROVED", "IN_PROGRESS", "BLOCKED", "CHANGES_REQUESTED"].includes(task.status)) {
        throw new DomainError("INVALID_STATE_TRANSITION", "Энэ төлөвт засах боломжгүй.", { status: task.status });
      }
      await c.query(
        `UPDATE tasks SET
            title = COALESCE($3, title),
            description = COALESCE($4, description),
            estimated_hours = COALESCE($5, estimated_hours),
            due_at = COALESCE($6, due_at),
            version = version + 1
          WHERE tenant_id = $1 AND id = $2`,
        [tenantId, taskId, input.title ?? null, input.description ?? null, input.estimated_hours ?? null, input.due_at ?? null],
      );
      for (const item of input.checklists ?? []) {
        await c.query(
          "INSERT INTO task_checklists (id, tenant_id, task_id, title) VALUES (gen_random_uuid(), $1, $2, $3)",
          [tenantId, taskId, item.title],
        );
      }
      await this.audit.recordFromContext(c, {
        tenantId,
        action: "task.updated",
        entityType: "task",
        entityId: taskId,
        after: { title: input.title ?? null, due_at: input.due_at ?? null, estimated_hours: input.estimated_hours ?? null },
      });
      return { id: taskId, updated: true };
    });
  }

  private async resolveRequesterManager(c: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> }, tenantId: string, membershipId: string): Promise<string> {
    // PRIMARY line first
    const line = await c.query(
      "SELECT manager_membership_id, manager_position_id FROM reporting_lines WHERE subordinate_membership_id = $1 AND line_type = 'PRIMARY' AND effective_to IS NULL LIMIT 1",
      [membershipId],
    );
    const l = line.rows[0];
    if (l?.manager_membership_id) return l.manager_membership_id as string;
    if (l?.manager_position_id) {
      const holder = await c.query(
        "SELECT membership_id FROM position_assignments WHERE position_id = $1 AND tenant_id = $2 AND effective_to IS NULL LIMIT 1",
        [l.manager_position_id, tenantId],
      );
      if (holder.rows[0]) return holder.rows[0].membership_id as string;
    }
    // fallback: unit head
    const head = await c.query(
      `SELECT u.head_position_id FROM position_assignments pa
         JOIN positions p ON p.id = pa.position_id AND p.tenant_id = pa.tenant_id
         JOIN org_units u ON u.id = p.org_unit_id AND u.tenant_id = p.tenant_id
        WHERE pa.membership_id = $1 AND pa.effective_to IS NULL ORDER BY pa.is_primary DESC LIMIT 1`,
      [membershipId],
    );
    if (head.rows[0]?.head_position_id) {
      const holder = await c.query(
        "SELECT membership_id FROM position_assignments WHERE position_id = $1 AND tenant_id = $2 AND effective_to IS NULL LIMIT 1",
        [head.rows[0].head_position_id, tenantId],
      );
      if (holder.rows[0] && holder.rows[0].membership_id !== membershipId) return holder.rows[0].membership_id as string;
    }
    // TOP_OF_TREE fallback: the tenant's single top manager approves when no line/head exists
    // (docs/02-domain/governance-and-org-model.md §4 step 3c)
    const top = await c.query(
      "SELECT id FROM tenant_memberships WHERE tenant_id = $1 AND is_top_manager = true AND status = 'ACTIVE' LIMIT 1",
      [tenantId],
    );
    if (top.rows[0]) return top.rows[0].id as string;
    throw new DomainError("POLICY_BLOCKED", "Шууд удирдлага олдсонгүй (MANAGER_MISSING).");
  }

  // Assignee picker: active members only, minimal columns (no roles, no status history).
  async assignableMembers(tenantId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const { rows } = await c.query(
        `SELECT tm.id, tm.display_name, u.email::text AS email
           FROM tenant_memberships tm
           JOIN users u ON u.id = tm.user_id
          WHERE tm.status = 'ACTIVE'
          ORDER BY tm.display_name`,
      );
      return rows;
    });
  }

  async assignableTargets(tenantId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const units = await c.query(
        `SELECT id, name FROM org_units
          WHERE is_active = true AND archived_at IS NULL
          ORDER BY sort_order, name`,
      );
      const groups = await c.query(
        `SELECT id, name FROM working_groups
          WHERE archived_at IS NULL
          ORDER BY start_date DESC, name`,
      );
      return { units: units.rows, groups: groups.rows };
    });
  }

  // SR-14: assignee sees only APPROVED+ tasks. Requester/manager see their own.
  async list(tenantId: string, membershipId: string, scope: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      if (scope === "assigned_to_me") {
        const { rows } = await c.query(
          `SELECT t.* FROM tasks t
             JOIN task_assignees ta ON ta.task_id = t.id AND ta.tenant_id = t.tenant_id
            WHERE ta.assignee_membership_id = $1 AND t.status IN ('APPROVED','IN_PROGRESS','BLOCKED','IN_REVIEW','CHANGES_REQUESTED')
            ORDER BY t.due_at`,
          [membershipId],
        );
        return rows;
      }
      // created_by_me and default: requester view
      const { rows } = await c.query(
        "SELECT * FROM tasks WHERE requester_membership_id = $1 ORDER BY created_at DESC",
        [membershipId],
      );
      return rows;
    });
  }

  async getById(tenantId: string, membershipId: string, taskId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const { rows } = await c.query("SELECT * FROM tasks WHERE id = $1", [taskId]);
      const task = rows[0];
      if (!task) throw new DomainError("NOT_FOUND", "Даалгавар олдсонгүй.");
      const isRequester = task.requester_membership_id === membershipId;
      if (!isRequester) {
        // SR-14: assignee can only see APPROVED+; others get 404 like non-existent
        const approved = await c.query(
          "SELECT 1 FROM task_assignees WHERE task_id = $1 AND assignee_membership_id = $2 LIMIT 1",
          [taskId, membershipId],
        );
        const statusOk = ["APPROVED", "IN_PROGRESS", "BLOCKED", "IN_REVIEW", "CHANGES_REQUESTED", "COMPLETED"].includes(task.status as string);
        if (approved.rows.length === 0 || !statusOk) {
          throw new DomainError("NOT_FOUND", "Даалгавар олдсонгүй.");
        }
      }
      const assignees = await c.query(
        "SELECT * FROM task_assignees WHERE task_id = $1",
        [taskId],
      );
      const checklists = await c.query(
        "SELECT * FROM task_checklists WHERE task_id = $1 ORDER BY sort_order",
        [taskId],
      );
      return { ...task, assignees: assignees.rows, checklists: checklists.rows };
    });
  }

  async cancel(tenantId: string, membershipId: string, taskId: string, reason: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      // Requester (or a manager over the requester) only: BOLA guard.
      const taskRes = await c.query<{ requester_membership_id: string }>(
        "SELECT requester_membership_id FROM tasks WHERE tenant_id = $1 AND id = $2 FOR UPDATE",
        [tenantId, taskId],
      );
      const task = taskRes.rows[0];
      if (!task) throw new DomainError("NOT_FOUND", "Даалгавар олдсонгүй.");
      if (task.requester_membership_id !== membershipId) {
        const isManager = await c.query(
          `WITH RECURSIVE subtree AS (
             SELECT manager_membership_id AS m FROM reporting_lines
              WHERE tenant_id = $1 AND subordinate_membership_id = $2 AND effective_to IS NULL
             UNION ALL
             SELECT rl.manager_membership_id FROM reporting_lines rl
              JOIN subtree s ON rl.subordinate_membership_id = s.m
              WHERE rl.tenant_id = $1 AND rl.effective_to IS NULL
           )
           SELECT 1 FROM subtree WHERE m = $3 LIMIT 1`,
          [tenantId, task.requester_membership_id, membershipId],
        );
        if (isManager.rows.length === 0) {
          throw new DomainError("FORBIDDEN", "Зөвхөн захиалагч эсвэл удирдлага цуцлана.");
        }
      }
      const { rows } = await c.query(
        "UPDATE tasks SET status = 'CANCELLED', archived_at = now(), version = version + 1 WHERE id = $1 AND tenant_id = $2 AND status IN ('DRAFT','PENDING_APPROVAL','APPROVED','IN_PROGRESS','BLOCKED','CHANGES_REQUESTED') RETURNING id",
        [taskId, tenantId],
      );
      if (rows.length === 0) throw new DomainError("INVALID_STATE_TRANSITION", "Даалгаврыг цуцлах боломжгүй.");
      await this.audit.recordFromContext(c, {
        tenantId,
        action: "task.cancelled",
        entityType: "task",
        entityId: taskId,
        before: { status: task.requester_membership_id === membershipId ? "CANCELLED_BY_REQUESTER" : "CANCELLED_BY_MANAGER" },
        reason,
      });
      return { ok: true };
    });
  }

  async addTimeLog(tenantId: string, membershipId: string, assigneeId: string, input: TimeLogInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const owner = await c.query(
        "SELECT id, task_id FROM task_assignees WHERE tenant_id = $3 AND id = $1 AND assignee_membership_id = $2",
        [assigneeId, membershipId, tenantId],
      );
      if (!owner.rows[0]) throw new DomainError("NOT_FOUND", "Гүйцэтгэгчийн мөр олдсонгүй.");
      const { rows } = await c.query(
        `INSERT INTO task_time_logs (id, tenant_id, task_assignee_id, membership_id, work_date, hours, note)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6) RETURNING *`,
        [tenantId, assigneeId, membershipId, input.work_date, input.hours, input.note ?? null],
      );
      await c.query(
        "UPDATE task_assignees SET logged_hours_total = logged_hours_total + $2 WHERE tenant_id = $3 AND id = $1",
        [assigneeId, input.hours, tenantId],
      );
      return rows[0];
    });
  }

  async updateProgress(tenantId: string, membershipId: string, assigneeId: string, input: ProgressInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const cur = await c.query(
        "SELECT status::text AS status, progress_pct FROM task_assignees WHERE tenant_id = $3 AND id = $1 AND assignee_membership_id = $2 FOR UPDATE",
        [assigneeId, membershipId, tenantId],
      );
      if (!cur.rows[0]) throw new DomainError("NOT_FOUND", "Гүйцэтгэгчийн мөр олдсонгүй.");
      const newStatus = input.status ?? cur.rows[0].status;
      const newPct = input.progress_pct ?? cur.rows[0].progress_pct;

      // Status rollup rule: BLOCKED > CHANGES_REQUESTED > IN_REVIEW > IN_PROGRESS
      const { rows: taskRow } = await c.query(
        "SELECT task_id FROM task_assignees WHERE tenant_id = $2 AND id = $1",
        [assigneeId, tenantId],
      );
      const taskId = taskRow[0].task_id;

      await c.query(
        `UPDATE task_assignees SET status = $2::task_status, progress_pct = $3,
            blocked_reason = $4, started_at = COALESCE(started_at, CASE WHEN $2 = 'IN_PROGRESS' THEN now() END),
            submitted_review_at = CASE WHEN $2 = 'IN_REVIEW' THEN now() ELSE submitted_review_at END,
            version = version + 1
          WHERE id = $1`,
        [assigneeId, newStatus, newPct, input.blocked_reason ?? null],
      );
      await c.query(
        `INSERT INTO task_status_history (id, tenant_id, task_assignee_id, from_status, to_status, changed_by, reason)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)`,
        [tenantId, assigneeId, cur.rows[0].status, newStatus, membershipId, input.blocked_reason ?? null],
      );

      // Roll up assignee statuses to the task
      const rollup = await c.query(
        `SELECT array_agg(status::text) AS statuses FROM task_assignees WHERE task_id = $1`,
        [taskId],
      );
      const statuses = (rollup.rows[0]?.statuses ?? []) as string[];
      const worst = statuses.includes("BLOCKED") ? "BLOCKED"
        : statuses.includes("CHANGES_REQUESTED") ? "CHANGES_REQUESTED"
        : statuses.includes("IN_REVIEW") ? "IN_REVIEW"
        : statuses.includes("IN_PROGRESS") ? "IN_PROGRESS"
        : statuses.every((s) => s === "COMPLETED") ? "COMPLETED"
        : "APPROVED";
      await c.query("UPDATE tasks SET status = $2::task_status, version = version + 1 WHERE tenant_id = $3 AND id = $1", [taskId, worst, tenantId]);
      await this.audit.recordFromContext(c, {
        tenantId,
        action: "task.progress_updated",
        entityType: "task",
        entityId: taskId,
        before: { status: cur.rows[0].status, progress_pct: cur.rows[0].progress_pct },
        after: { status: newStatus, progress_pct: newPct },
      });
      return { status: newStatus, progress_pct: newPct, task_status: worst };
    });
  }

  // S06 checklist toggle: only an assignee on this task (or its requester) may mark items.
  async toggleChecklist(
    tenantId: string,
    membershipId: string,
    taskId: string,
    itemId: string,
    input: { is_done: boolean },
  ) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const access = await c.query(
        `SELECT 1 FROM tasks t
           LEFT JOIN task_assignees ta ON ta.task_id = t.id AND ta.assignee_membership_id = $3
          WHERE t.tenant_id = $1 AND t.id = $2 AND (t.requester_membership_id = $3 OR ta.id IS NOT NULL)
          LIMIT 1`,
        [tenantId, taskId, membershipId],
      );
      if (access.rows.length === 0) throw new DomainError("NOT_FOUND", "Даалгавар олдсонгүй.");
      const { rows } = await c.query(
        `UPDATE task_checklists
            SET is_done = $4, done_by = CASE WHEN $4 THEN $3::uuid ELSE NULL END,
                done_at = CASE WHEN $4 THEN now() ELSE NULL END
          WHERE tenant_id = $1 AND task_id = $2 AND id = $5
          RETURNING *`,
        [tenantId, taskId, membershipId, input.is_done, itemId],
      );
      if (!rows[0]) throw new DomainError("NOT_FOUND", "Шалгуур олдсонгүй.");
      await this.audit.recordFromContext(c, {
        tenantId,
        action: "task.checklist_toggled",
        entityType: "task",
        entityId: taskId,
        after: { item_id: itemId, is_done: input.is_done },
      });
      return rows[0];
    });
  }

  async review(tenantId: string, reviewerId: string, assigneeId: string, input: ReviewInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const cur = await c.query<{ task_id: string; status: string; assignee_membership_id: string }>(
        "SELECT task_id, status::text AS status, assignee_membership_id FROM task_assignees WHERE tenant_id = $1 AND id = $2 FOR UPDATE",
        [tenantId, assigneeId],
      );
      if (!cur.rows[0]) throw new DomainError("NOT_FOUND", "Гүйцэтгэгчийн мөр олдсонгүй.");
      const taskId = cur.rows[0].task_id;
      if (cur.rows[0].status !== "IN_REVIEW") {
        throw new DomainError("INVALID_STATE_TRANSITION", "Хянах төлөвт байгаа ажил л хүлээн авна.");
      }
      // Reviewer must be the task requester or a manager over the assignee: BOLA guard.
      const taskRes = await c.query<{ requester_membership_id: string }>(
        "SELECT requester_membership_id FROM tasks WHERE tenant_id = $1 AND id = $2",
        [tenantId, taskId],
      );
      const isRequester = taskRes.rows[0]?.requester_membership_id === reviewerId;
      let isManager = false;
      if (!isRequester) {
        const mgr = await c.query(
          `WITH RECURSIVE subtree AS (
             SELECT manager_membership_id AS m FROM reporting_lines
              WHERE tenant_id = $1 AND subordinate_membership_id = $2 AND effective_to IS NULL
             UNION ALL
             SELECT rl.manager_membership_id FROM reporting_lines rl
              JOIN subtree s ON rl.subordinate_membership_id = s.m
              WHERE rl.tenant_id = $1 AND rl.effective_to IS NULL
           )
           SELECT 1 FROM subtree WHERE m = $3 LIMIT 1`,
          [tenantId, cur.rows[0].assignee_membership_id, reviewerId],
        );
        isManager = mgr.rows.length > 0;
      }
      if (!isRequester && !isManager) {
        throw new DomainError("FORBIDDEN", "Зөвхөн захиалагч эсвэл удирдлага хянана.");
      }

      if (input.action === "APPROVE_COMPLETION") {
        // S06: all checklists done before closing
        const undone = await c.query(
          "SELECT count(*)::int AS n FROM task_checklists WHERE task_id = $1 AND is_done = false",
          [taskId],
        );
        if (undone.rows[0].n > 0) {
          throw new DomainError("POLICY_BLOCKED", "Шалгуур бүр биелээгүй тул хаах боломжгүй.");
        }
        await c.query(
          "UPDATE task_assignees SET status = 'COMPLETED', completed_at = now(), version = version + 1 WHERE tenant_id = $2 AND id = $1",
          [assigneeId, tenantId],
        );
      } else {
        if (!input.reason || input.reason.trim().length === 0) {
          throw new DomainError("VALIDATION_ERROR", "Буцаах шалтгаан заавал бичнэ.");
        }
        await c.query(
          "UPDATE task_assignees SET status = 'CHANGES_REQUESTED', blocked_reason = $2, version = version + 1 WHERE tenant_id = $3 AND id = $1",
          [assigneeId, input.reason, tenantId],
        );
      }
      await c.query(
        `INSERT INTO task_status_history (id, tenant_id, task_assignee_id, from_status, to_status, changed_by, reason)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)`,
        [tenantId, assigneeId, cur.rows[0].status, input.action === "APPROVE_COMPLETION" ? "COMPLETED" : "CHANGES_REQUESTED", reviewerId, input.reason ?? null],
      );

      // Roll up to task
      const rollup = await c.query("SELECT array_agg(status::text) AS statuses FROM task_assignees WHERE tenant_id = $2 AND task_id = $1", [taskId, tenantId]);
      const statuses = (rollup.rows[0]?.statuses ?? []) as string[];
      const worst = statuses.includes("BLOCKED") ? "BLOCKED"
        : statuses.includes("CHANGES_REQUESTED") ? "CHANGES_REQUESTED"
        : statuses.includes("IN_REVIEW") ? "IN_REVIEW"
        : statuses.includes("IN_PROGRESS") ? "IN_PROGRESS"
        : statuses.every((s) => s === "COMPLETED") ? "COMPLETED"
        : "APPROVED";
      const { rows: doneRows } = await c.query(
        "UPDATE tasks SET status = $2::task_status, completed_at = CASE WHEN $2 = 'COMPLETED' THEN now() ELSE completed_at END, version = version + 1 WHERE tenant_id = $3 AND id = $1 RETURNING status::text AS status",
        [taskId, worst, tenantId],
      );
      await this.audit.recordFromContext(c, {
        tenantId,
        action: input.action === "APPROVE_COMPLETION" ? "task.completion_approved" : "task.changes_requested",
        entityType: "task",
        entityId: taskId,
        after: { assignee_id: assigneeId, task_status: doneRows[0]?.status },
        reason: input.reason ?? null,
      });
      return { task_status: doneRows[0]?.status };
    });
  }

  // S08 handover (api-spec §1): requester moves remaining work to a new person.
  // Old row keeps its own logged hours and closes (transferred_at). The new row
  // starts as PENDING_APPROVAL -> a fresh approval request opens for the new
  // person's manager (SR-14: nothing visible to the new assignee until approval).
  async handover(tenantId: string, membershipId: string, assigneeId: string, input: HandoverInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const cur = await c.query<{
        task_id: string;
        task_target_id: string | null;
        assignee_membership_id: string;
        allocated_hours: string | null;
        logged_hours_total: string;
        status: string;
        effective_due_at: Date;
        effective_priority: string;
      }>(
        `SELECT ta.task_id, ta.task_target_id, ta.assignee_membership_id, ta.allocated_hours,
                ta.logged_hours_total, ta.status::text AS status, ta.effective_due_at,
                ta.effective_priority::text AS effective_priority
           FROM task_assignees ta
          WHERE ta.tenant_id = $1 AND ta.id = $2 FOR UPDATE`,
        [tenantId, assigneeId],
      );
      const curRow = cur.rows[0];
      if (!curRow) throw new DomainError("NOT_FOUND", "Гүйцэтгэгчийн мөр олдсонгүй.");

      // Requester (or the assignee themself) performs the handover.
      const taskRes = await c.query<{ requester_membership_id: string }>(
        "SELECT requester_membership_id FROM tasks WHERE tenant_id = $1 AND id = $2",
        [tenantId, curRow.task_id],
      );
      const isRequester = taskRes.rows[0]?.requester_membership_id === membershipId;
      const isAssignee = curRow.assignee_membership_id === membershipId;
      if (!isRequester && !isAssignee) {
        throw new DomainError("FORBIDDEN", "Зөвхөн захиалагч эсвэл гүйцэтгэгч шилжүүлнэ.");
      }
      if (!["APPROVED", "IN_PROGRESS", "BLOCKED", "CHANGES_REQUESTED"].includes(curRow.status)) {
        throw new DomainError("INVALID_STATE_TRANSITION", "Энэ төлөвт шилжүүлэх боломжгүй.", { status: curRow.status });
      }
      if (input.to_membership_id === curRow.assignee_membership_id) {
        throw new DomainError("VALIDATION_ERROR", "Өөрөө өөртөө шилжүүлэхгүй.");
      }
      const allocated = curRow.allocated_hours !== null ? Number(curRow.allocated_hours) : 0;
      const logged = Number(curRow.logged_hours_total);
      if (input.remaining_hours > allocated - logged) {
        throw new DomainError("VALIDATION_ERROR", "Үлдэгдэл цаг хуваарилсан цагаас хэтэрсэн.", {
          allocated,
          logged,
          requested: input.remaining_hours,
        });
      }

      // New person's unit at handover time (PRD S07: unit snapshot stays with the era).
      const unitRes = await c.query<{ org_unit_id: string | null }>(
        `SELECT p.org_unit_id FROM position_assignments pa
           JOIN positions p ON p.id = pa.position_id AND p.tenant_id = pa.tenant_id
          WHERE p.tenant_id = $1 AND pa.membership_id = $2 AND pa.effective_to IS NULL
          ORDER BY pa.is_primary DESC LIMIT 1`,
        [tenantId, input.to_membership_id],
      );
      const newDue = input.due_at ? new Date(input.due_at) : curRow.effective_due_at;

      // Close old row: keep its own logged hours, mark transferred.
      await c.query(
        `UPDATE task_assignees
            SET status = 'CANCELLED', transferred_at = now(), version = version + 1
          WHERE tenant_id = $1 AND id = $2`,
        [tenantId, assigneeId],
      );
      await c.query(
        `INSERT INTO task_status_history (id, tenant_id, task_assignee_id, from_status, to_status, changed_by, reason)
         VALUES (gen_random_uuid(), $1, $2, $3::task_status, 'CANCELLED', $4, $5)`,
        [tenantId, assigneeId, curRow.status, membershipId, input.reason],
      );

      // New assignee row in PENDING_APPROVAL; no visibility until approved (SR-14).
      const inserted = await c.query<{ id: string }>(
        `INSERT INTO task_assignees
           (id, tenant_id, task_id, task_target_id, assignee_membership_id, status,
            allocated_hours, logged_hours_total, progress_pct, effective_due_at,
            effective_priority, assigned_unit_id)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, 'PENDING_APPROVAL', $5, 0, 0, $6, $7, $8)
         RETURNING id`,
        [
          tenantId,
          curRow.task_id,
          curRow.task_target_id,
          input.to_membership_id,
          input.remaining_hours,
          newDue,
          curRow.effective_priority,
          unitRes.rows[0]?.org_unit_id ?? null,
        ],
      );
      const newAssigneeId = inserted.rows[0]?.id;
      if (!newAssigneeId) throw new DomainError("DATA_INCOMPLETE", "Шинэ гүйцэтгэгчийн мөр үүсээгүй.");

      // Fresh approval request for the new person's manager.
      const policyVersion = (await c.query(
        "SELECT active_version_id FROM approval_policies WHERE tenant_id = $1 AND is_default = true LIMIT 1",
        [tenantId],
      )).rows[0]?.active_version_id;
      if (!policyVersion) throw new DomainError("DATA_INCOMPLETE", "Идэвхтэй батлах журам байхгүй.");
      const manager = await this.resolveRequesterManager(c, tenantId, input.to_membership_id);
      const req = await c.query<{ id: string }>(
        `INSERT INTO approval_requests
           (id, tenant_id, task_target_id, subject_kind, policy_version_id, matched_rule_code, decision_mode,
            status, submitted_by, workload_snapshot_on_submit)
         VALUES (gen_random_uuid(), $1, $2, 'TASK', $3, 'DIRECT_MANAGER_DEFAULT', 'REQUIRE_APPROVAL', 'PENDING', $4, '{}'::jsonb)
         RETURNING id`,
        [tenantId, curRow.task_target_id, policyVersion, membershipId],
      );
      const requestId = req.rows[0]?.id;
      if (!requestId) throw new DomainError("DATA_INCOMPLETE", "Батлах хүсэлт үүсээгүй.");
      await c.query(
        `INSERT INTO approval_steps
           (id, tenant_id, approval_request_id, step_order, approver_strategy, approver_membership_id, allowed_actions, status)
         VALUES (gen_random_uuid(), $1, $2, 1, 'DIRECT_MANAGER', $3, $4::jsonb, 'PENDING')`,
        [tenantId, requestId, manager, JSON.stringify(["APPROVE", "REJECT", "DELEGATE", "COUNTER_PROPOSE"])],
      );

      // Rollup: worst of remaining assignees on the task.
      const rollup = await c.query(
        "SELECT array_agg(status::text) AS statuses FROM task_assignees WHERE tenant_id = $1 AND task_id = $2 AND id <> $3",
        [tenantId, curRow.task_id, newAssigneeId],
      );
      const statuses = (rollup.rows[0]?.statuses ?? []) as string[];
      const worst = statuses.includes("BLOCKED") ? "BLOCKED"
        : statuses.includes("CHANGES_REQUESTED") ? "CHANGES_REQUESTED"
        : statuses.includes("IN_REVIEW") ? "IN_REVIEW"
        : statuses.includes("PENDING_APPROVAL") ? "PENDING_APPROVAL"
        : statuses.includes("IN_PROGRESS") ? "IN_PROGRESS"
        : statuses.length > 0 && statuses.every((s) => s === "COMPLETED") ? "COMPLETED"
        : "APPROVED";
      await c.query("UPDATE tasks SET status = $2::task_status, version = version + 1 WHERE tenant_id = $3 AND id = $1", [curRow.task_id, worst, tenantId]);

      await this.audit.recordFromContext(c, {
        tenantId,
        action: "task.handover",
        entityType: "task",
        entityId: curRow.task_id,
        after: {
          old_assignee_id: assigneeId,
          new_assignee_id: newAssigneeId,
          to_membership_id: input.to_membership_id,
          remaining_hours: input.remaining_hours,
          approval_request_id: requestId,
        },
      });
      return {
        data: {
          old_assignee_id: assigneeId,
          new_assignee_id: newAssigneeId,
          to_membership_id: input.to_membership_id,
          remaining_hours: input.remaining_hours,
          approval_request_id: requestId,
          task_status: worst,
        },
      };
    });
  }
}
