import { Inject, Injectable } from "@nestjs/common";
import { DomainError } from "@eduflow/shared";
import { DB_POOL, type DBPool } from "../../platform/db/db-tokens.js";
import { TenantContextService } from "../../platform/db/tenant-context.service.js";
import { type QueryableClient } from "../../platform/db/transaction.js";
import { MIN_OVERLOAD_REASON_LENGTH, type DecideActionInput, type RespondCounterInput } from "./approval.schemas.js";
import { PolicyEvaluatorService, type RequestContext } from "./policy-evaluator.service.js";
import { WorkloadCalculatorService, type WorkloadSnapshot } from "./workload-calculator.service.js";
import { AuditService } from "../../common/audit.service.js";

interface AuthenticatedRequestLike {
  user: { sub: string; membershipId: string; tenantId: string; roles: string[] };
}

const REQUEST_ACTIONS = ["APPROVE", "REJECT", "DELEGATE", "COUNTER_PROPOSE"] as const;
const DIRECTIVE_ACTIONS = ["ACKNOWLEDGE_DISPATCH", "DELEGATE", "REQUEST_ADJUSTMENT"] as const;

// Task status rollup order: worst status wins (approval-policy-engine §Хэрэгжилтийн төлөv)
const ROLLUP_ORDER = [
  "DRAFT",
  "APPROVED",
  "IN_PROGRESS",
  "IN_REVIEW",
  "CHANGES_REQUESTED",
  "BLOCKED",
  "COUNTER_PROPOSED",
  "PENDING_APPROVAL",
  "REJECTED",
  "CANCELLED",
  "COMPLETED",
  "ARCHIVED",
] as const;

function worstStatus(statuses: string[]): string {
  let worst = statuses[0] ?? "DRAFT";
  for (const s of statuses) {
    if (ROLLUP_ORDER.indexOf(s as (typeof ROLLUP_ORDER)[number]) > ROLLUP_ORDER.indexOf(worst as (typeof ROLLUP_ORDER)[number])) {
      worst = s;
    }
  }
  return worst;
}

@Injectable()
export class ApprovalsService {
  constructor(
    @Inject(DB_POOL) private readonly pool: DBPool,
    @Inject(TenantContextService) private readonly tenantContext: TenantContextService,
    @Inject(PolicyEvaluatorService) private readonly policyEvaluator: PolicyEvaluatorService,
    @Inject(WorkloadCalculatorService) private readonly workloadCalculator: WorkloadCalculatorService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  // Inbox: PENDING steps where I am the effective approver (incl. delegations), SLA ASC.
  async inbox(req: AuthenticatedRequestLike): Promise<Record<string, unknown>> {
    const { tenantId, membershipId } = req.user;
    return this.tenantContext.runInTenant(tenantId, async (tx) => {
      const { rows } = await tx.query<Record<string, unknown>>(
        `SELECT s.id AS step_id,
                s.version AS step_version,
                s.approval_request_id,
                s.step_order,
                s.approver_strategy,
                s.sla_due_at,
                s.allowed_actions,
                s.status::text AS step_status,
                r.status::text AS request_status,
                r.subject_kind,
                r.task_target_id,
                tt.target_type::text AS target_type,
                r.matched_rule_code,
                r.decision_mode,
                r.submitted_by,
                r.submitted_at,
                t.id AS task_id,
                t.task_code,
                t.title,
                t.priority::text AS task_priority,
                t.assignment_kind::text AS assignment_kind,
                t.due_at,
                t.estimated_hours,
                ap.display_name AS approver_name,
                orig.display_name AS original_approver_name,
                req_m.display_name AS requester_name
           FROM approval_steps s
           JOIN approval_requests r ON r.tenant_id = s.tenant_id AND r.id = s.approval_request_id
      LEFT JOIN task_targets tt ON tt.tenant_id = s.tenant_id AND tt.id = r.task_target_id
      LEFT JOIN tasks t ON t.tenant_id = s.tenant_id AND t.id = tt.task_id
           JOIN tenant_memberships ap ON ap.tenant_id = s.tenant_id AND ap.id = s.approver_membership_id
      LEFT JOIN tenant_memberships orig ON orig.tenant_id = s.tenant_id AND orig.id = s.original_approver_id
           JOIN tenant_memberships req_m ON req_m.tenant_id = r.tenant_id AND req_m.id = r.submitted_by
          WHERE s.tenant_id = $1
            AND s.status = 'PENDING'
            AND (s.approver_membership_id = $2
                 OR s.approver_membership_id IN (
                   SELECT dr.delegate_membership_id
                     FROM delegation_rules dr
                    WHERE dr.tenant_id = $1
                      AND dr.delegator_membership_id = $2
                      AND dr.is_active = true
                      AND dr.valid_from <= now()
                      AND dr.valid_to > now()
                 ))
          ORDER BY s.sla_due_at ASC NULLS LAST, s.step_order ASC`,
        [tenantId, membershipId],
      );
      return { data: rows };
    });
  }

  async getRequestDetail(req: AuthenticatedRequestLike, requestId: string): Promise<Record<string, unknown>> {
    const { tenantId, membershipId } = req.user;
    return this.tenantContext.runInTenant(tenantId, async (tx) => {
      const requestRes = await tx.query<Record<string, unknown>>(
        `SELECT r.*, t.task_code, t.title AS task_title, t.assignment_kind::text AS assignment_kind,
                tt.target_type::text AS target_type, tt.target_membership_id, tt.target_org_unit_id,
                req_m.display_name AS requester_name
           FROM approval_requests r
      LEFT JOIN task_targets tt ON tt.tenant_id = r.tenant_id AND tt.id = r.task_target_id
      LEFT JOIN tasks t ON t.tenant_id = r.tenant_id AND t.id = tt.task_id
           JOIN tenant_memberships req_m ON req_m.tenant_id = r.tenant_id AND req_m.id = r.submitted_by
          WHERE r.tenant_id = $1 AND r.id = $2`,
        [tenantId, requestId],
      );
      const request = requestRes.rows[0];
      if (!request) throw new DomainError("NOT_FOUND", "Батлах хүсэлт олдсонгүй.");

      // SR-02/SR-03: only the requester, a step approver (or their active delegate)
      // may read request detail. Everyone else gets 404 like non-existent.
      const accessRes = await tx.query(
        `SELECT 1 WHERE EXISTS (
           SELECT 1 FROM approval_requests r2
            WHERE r2.tenant_id = $1 AND r2.id = $2 AND r2.submitted_by = $3
         ) OR EXISTS (
           SELECT 1 FROM approval_steps s
            WHERE s.tenant_id = $1 AND s.approval_request_id = $2
              AND (s.approver_membership_id = $3 OR s.approver_membership_id IN (
                    SELECT dr.delegate_membership_id
                      FROM delegation_rules dr
                     WHERE dr.tenant_id = $1
                       AND dr.delegator_membership_id = s.approver_membership_id
                       AND dr.delegate_membership_id = $3
                       AND dr.is_active = true
                       AND dr.valid_from <= now()
                       AND dr.valid_to > now()
                  ))
         ) OR EXISTS (
           SELECT 1 FROM tasks t
             JOIN task_targets tt ON tt.tenant_id = t.tenant_id AND tt.task_id = t.id
            WHERE t.tenant_id = $1
              AND tt.id = (SELECT task_target_id FROM approval_requests WHERE tenant_id = $1 AND id = $2)
              AND t.requester_membership_id = $3
         ) LIMIT 1`,
        [tenantId, requestId, membershipId],
      );
      if (accessRes.rows.length === 0) {
        throw new DomainError("NOT_FOUND", "Батлах хүсэлт олдсонгүй.");
      }

      const stepsRes = await tx.query<Record<string, unknown>>(
        `SELECT s.*, ap.display_name AS approver_name, orig.display_name AS original_approver_name
           FROM approval_steps s
           JOIN tenant_memberships ap ON ap.tenant_id = s.tenant_id AND ap.id = s.approver_membership_id
      LEFT JOIN tenant_memberships orig ON orig.tenant_id = s.tenant_id AND orig.id = s.original_approver_id
          WHERE s.tenant_id = $1 AND s.approval_request_id = $2
          ORDER BY s.step_order ASC`,
        [tenantId, requestId],
      );

      const actionsRes = await tx.query<Record<string, unknown>>(
        `SELECT a.*, m.display_name AS actor_name
           FROM approval_actions a
           JOIN tenant_memberships m ON m.tenant_id = a.tenant_id AND m.id = a.actor_membership_id
          WHERE a.tenant_id = $1 AND a.approval_request_id = $2
          ORDER BY a.created_at ASC`,
        [tenantId, requestId],
      );

      const countersRes = await tx.query<Record<string, unknown>>(
        `SELECT c.*, m.display_name AS proposer_name
           FROM counter_proposals c
           JOIN tenant_memberships m ON m.tenant_id = c.tenant_id AND m.id = c.proposed_by
          WHERE c.tenant_id = $1 AND c.approval_request_id = $2
          ORDER BY c.created_at ASC`,
        [tenantId, requestId],
      );

      const snapshot = request.workload_snapshot_on_submit as WorkloadSnapshot;
      return {
        data: {
          request,
          steps: stepsRes.rows,
          actions: actionsRes.rows,
          counter_proposals: countersRes.rows,
          workload_snapshot_on_submit: snapshot ?? null,
        },
      };
    });
  }

  // Decision entry point. One transaction, advisory lock, fresh workload, policy apply.
  async decide(req: AuthenticatedRequestLike, stepId: string, input: DecideActionInput): Promise<Record<string, unknown>> {
    const { tenantId, membershipId } = req.user;
    return this.tenantContext.runInTenant(tenantId, (tx) =>
      this.decideInTx(tenantId, membershipId, stepId, input, tx),
    );
  }

  private async decideInTx(
    tenantId: string,
    actorMembershipId: string,
    stepId: string,
    input: DecideActionInput,
    tx: QueryableClient,
  ): Promise<Record<string, unknown>> {
    // 1. Load step + request + task + target with optimistic version check (ADR-007)
    const stepRes = await tx.query<{
      id: string;
      approval_request_id: string;
      step_order: number;
      approver_membership_id: string;
      original_approver_id: string | null;
      allowed_actions: string[];
      status: string;
      version: number;
      sla_due_at: Date | null;
      on_sla_breach: string;
      request_id: string;
      request_status: string;
      request_version: number;
      policy_version_id: string;
      matched_rule_code: string;
      decision_mode: string;
      overload_guard: string;
      subject_kind: string;
      task_target_id: string | null;
      submitted_by: string;
      task_id: string | null;
      task_version: number | null;
      task_status: string | null;
      assignment_kind: string;
      requester_membership_id: string;
      target_status: string | null;
      target_version: number | null;
      assignee_membership_id: string | null;
      assignee_version: number | null;
      assignee_status: string | null;
    }>(
      `SELECT s.id, s.approval_request_id, s.step_order, s.approver_membership_id, s.original_approver_id,
              s.allowed_actions, s.status::text AS status, s.version, s.sla_due_at, s.on_sla_breach,
              r.id AS request_id, r.status::text AS request_status, r.version AS request_version,
              r.policy_version_id, r.matched_rule_code, r.decision_mode, r.overload_guard,
              r.subject_kind::text AS subject_kind,
              r.task_target_id, r.submitted_by,
              t.id AS task_id, t.version AS task_version, t.status::text AS task_status,
              t.assignment_kind::text AS assignment_kind, t.requester_membership_id,
              tt.status::text AS target_status, tt.version AS target_version,
              ta.assignee_membership_id, ta.version AS assignee_version, ta.status::text AS assignee_status
         FROM approval_steps s
         JOIN approval_requests r ON r.tenant_id = s.tenant_id AND r.id = s.approval_request_id
    LEFT JOIN task_targets tt ON tt.tenant_id = r.tenant_id AND tt.id = r.task_target_id
    LEFT JOIN tasks t ON t.tenant_id = r.tenant_id AND t.id = tt.task_id
    LEFT JOIN task_assignees ta ON ta.tenant_id = r.tenant_id AND ta.task_target_id = tt.id
        WHERE s.tenant_id = $1 AND s.id = $2`,
      [tenantId, stepId],
    );
    const step = stepRes.rows[0];
    if (!step) throw new DomainError("NOT_FOUND", "Батлах алхам олдсонгүй.");
    if (step.status !== "PENDING") {
      throw new DomainError("INVALID_STATE_TRANSITION", "Энэ алхам аль хэдийн шийдэгдсэн байна.", {
        current_status: step.status,
      });
    }
    if (step.request_status !== "PENDING" && step.request_status !== "COUNTER_PROPOSED") {
      throw new DomainError("INVALID_STATE_TRANSITION", "Хүсэлт шийдвэрлэгдсэн тул үйлдэл хийх боломжгүй.", {
        request_status: step.request_status,
      });
    }

    // 2. Actor must be the effective approver or an active delegate (SR-03)
    const isDirectApprover = step.approver_membership_id === actorMembershipId;
    let actedOnBehalfOf: string | null = null;
    if (!isDirectApprover) {
      const delegateRes = await tx.query<{ delegator_membership_id: string }>(
        `SELECT delegator_membership_id
           FROM delegation_rules
          WHERE tenant_id = $1
            AND delegate_membership_id = $2
            AND delegator_membership_id = $3
            AND is_active = true
            AND valid_from <= now()
            AND valid_to > now()
          LIMIT 1`,
        [tenantId, actorMembershipId, step.approver_membership_id],
      );
      if (!delegateRes.rows[0]) {
        throw new DomainError("NOT_ASSIGNED_APPROVER", "Та энэ батлах шатны батлагч биш байна.");
      }
      actedOnBehalfOf = step.approver_membership_id;
    }

    // 3. Assignment-kind action-set gate (api-spec §2.6)
    const isDirective = step.assignment_kind === "DIRECTIVE";
    if (isDirective) {
      if (!(DIRECTIVE_ACTIONS as readonly string[]).includes(input.action_type)) {
        throw new DomainError(
          "DIRECTIVE_CANNOT_BE_REJECTED",
          "Тушаалын шийдвэрт зөвхөн ACKNOWLEDGE_DISPATCH, DELEGATE, REQUEST_ADJUSTMENT зөвшөөрнө.",
          { action_type: input.action_type },
        );
      }
    } else {
      if (!(REQUEST_ACTIONS as readonly string[]).includes(input.action_type)) {
        throw new DomainError("VALIDATION_ERROR", "Хүсэлтийн үйлдлийн төрөл буруу байна.", {
          action_type: input.action_type,
        });
      }
    }
    if (input.action_type === "DELEGATE" && !input.delegate_to_membership_id) {
      throw new DomainError("VALIDATION_ERROR", "DELEGATE үйлдэлд delegate_to_membership_id заавал шаардлагатай.");
    }
    if (input.action_type === "COUNTER_PROPOSE" && !input.counter_proposal) {
      throw new DomainError("VALIDATION_ERROR", "COUNTER_PROPOSE үйлдэлд counter_proposal заавал шаардлагатай.");
    }

    // ORG_UNIT / WORKING_GROUP target: approve needs a distribution plan (api-spec §2.6).
    // Without it nobody would receive the task, so the request stays pending.
    if (input.action_type === "APPROVE" || input.action_type === "ACKNOWLEDGE_DISPATCH") {
      const tt = await tx.query<{ target_type: string }>(
        `SELECT tt.target_type::text AS target_type
           FROM approval_requests r JOIN task_targets tt ON tt.tenant_id = r.tenant_id AND tt.id = r.task_target_id
          WHERE r.tenant_id = $1 AND r.id = $2`,
        [tenantId, step.request_id],
      );
      const targetType = tt.rows[0]?.target_type;
      const dist = "distribution" in input ? input.distribution : undefined;
      if ((targetType === "ORG_UNIT" || targetType === "WORKING_GROUP") && !(dist?.mode === "SELECT_MEMBERS" && dist.members?.length)) {
        throw new DomainError(
          "DISTRIBUTION_REQUIRED",
          "Нэгж / ажлын бүлэгт өгсөн даалгаврыг батлахдаа хариуцагч гишүүдийг сонгож, цаг хуваарилна уу.",
          { target_type: targetType },
        );
      }
    }

    // 4. Optimistic version check on the step (409 VERSION_CONFLICT if stale)
    const stepUpdate = await tx.query<{ id: string }>(
      `UPDATE approval_steps
          SET version = version + 1
        WHERE tenant_id = $1 AND id = $2 AND version = $3 AND status = 'PENDING'
        RETURNING id`,
      [tenantId, stepId, input.version],
    );
    if (!stepUpdate.rows[0]) {
      throw new DomainError("VERSION_CONFLICT", "Алхамын хувилбар хуучирсан байна. Дахин ачааллаад оролдоно уу.", {
        expected_version: input.version,
      });
    }

    // 5. Advisory lock on the assignee membership: serializes concurrent decisions on the
    // same employee's workload (approval-policy-engine §Зэрэг шийдвэрийн түгжээ).
    let lockMembershipId = actorMembershipId;
    if (step.assignee_membership_id) {
      lockMembershipId = step.assignee_membership_id;
    }
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [lockMembershipId]);

    // 6. Fresh workload calc AFTER the lock (no stale snapshot decisions).
    // The task under decision is NOT yet in task_assignees (SR-14), so its load must be
    // injected as the Proposed layer: COUNTER_PROPOSE uses the counter values, APPROVE /
    // ACKNOWLEDGE_DISPATCH use the request's target task values.
    const cp = "counter_proposal" in input ? input.counter_proposal : undefined;
    let proposed: { hours: number; dueAt: Date; priority: string } | null = null;
    if (input.action_type === "COUNTER_PROPOSE" && cp?.proposed_hours) {
      proposed = {
        hours: cp.proposed_hours,
        dueAt: cp.proposed_due_at ? new Date(cp.proposed_due_at) : new Date(),
        priority: cp.proposed_priority ?? "MEDIUM",
      };
    } else if (input.action_type === "APPROVE" || input.action_type === "ACKNOWLEDGE_DISPATCH") {
      if (step.task_target_id) {
        const targetRes = await tx.query<{
          requested_hours: string | null;
          effective_due_at: Date;
          effective_priority: string;
          target_membership_id: string | null;
        }>(
          `SELECT requested_hours, effective_due_at, effective_priority::text AS effective_priority, target_membership_id
             FROM task_targets WHERE tenant_id = $1 AND id = $2`,
          [tenantId, step.task_target_id],
        );
        const t = targetRes.rows[0];
        if (t && t.target_membership_id === lockMembershipId) {
          proposed = {
            hours: t.requested_hours !== null ? Number(t.requested_hours) : 0,
            dueAt: new Date(t.effective_due_at),
            priority: t.effective_priority,
          };
        }
      }
    }
    const snapshot = await this.workloadCalculator.computeSnapshot(tenantId, lockMembershipId, tx, proposed);

    // 7. Overload guard: projected >= 100% requires a >=15 char reason (422 OVERLOAD_REASON_REQUIRED)
    if (
      step.overload_guard === "REQUIRE_REASON" &&
      snapshot.peak_week_projected_pct !== null &&
      snapshot.peak_week_projected_pct >= 100 &&
      (input.action_type === "APPROVE" || input.action_type === "ACKNOWLEDGE_DISPATCH")
    ) {
      const reason = (input.reason ?? "").trim();
      if (reason.length < MIN_OVERLOAD_REASON_LENGTH) {
        throw new DomainError(
          "OVERLOAD_REASON_REQUIRED",
          `Ажилтан ${snapshot.peak_week_projected_pct.toFixed(1)}% хэт ачаалалтай тул зөвшөөрөх шалтгаан бичих шаардлагатай.`,
          { projected_pct: snapshot.peak_week_projected_pct, min_reason_length: MIN_OVERLOAD_REASON_LENGTH },
        );
      }
    }

    // 8. Apply action per type; write action history; update step/request/task statuses.
    const requestId = step.request_id;
    let newStepStatus: string;
    let newRequestStatus: string = step.request_status;
    let newTaskStatus: string | null = null;

    switch (input.action_type) {
      case "APPROVE":
      case "ACKNOWLEDGE_DISPATCH":
        newStepStatus = input.action_type === "APPROVE" ? "APPROVED" : "APPROVED";
        newRequestStatus = "APPROVED";
        newTaskStatus = "APPROVED";
        break;
      case "REJECT":
        newStepStatus = "REJECTED";
        newRequestStatus = "REJECTED";
        newTaskStatus = "REJECTED";
        break;
      case "DELEGATE": {
        newStepStatus = "DELEGATED";
        // Delegation creates a new PENDING step for the delegate (governance §4.1)
        const delegateId = input.delegate_to_membership_id!;
        const selfRes = await tx.query<{ id: string }>(
          "SELECT id FROM tenant_memberships WHERE tenant_id = $1 AND id = $2",
          [tenantId, delegateId],
        );
        if (!selfRes.rows[0]) throw new DomainError("NOT_FOUND", "Орлон гүйцэтгэгч олдсонгүй.");
        const maxRes = await tx.query<{ max_order: number }>(
          "SELECT COALESCE(MAX(step_order), 0) AS max_order FROM approval_steps WHERE tenant_id = $1 AND approval_request_id = $2",
          [tenantId, requestId],
        );
        await tx.query(
          `INSERT INTO approval_steps
             (id, tenant_id, approval_request_id, step_order, approver_strategy, approver_membership_id,
              original_approver_id, allowed_actions, status, sla_due_at, on_sla_breach)
           VALUES (gen_random_uuid(), $1, $2, $3, 'DELEGATED', $4, $5, $6::jsonb, 'PENDING',
                   now() + interval '3 days', 'NOTIFY_ONLY')`,
          [
            tenantId,
            requestId,
            (maxRes.rows[0]?.max_order ?? 0) + 1,
            delegateId,
            step.approver_membership_id,
            JSON.stringify(REQUEST_ACTIONS),
          ],
        );
        newRequestStatus = "PENDING";
        break;
      }
      case "COUNTER_PROPOSE": {
        newStepStatus = "COUNTER_PROPOSED";
        newRequestStatus = "COUNTER_PROPOSED";
        newTaskStatus = "COUNTER_PROPOSED";
        const cp = input.counter_proposal!;
        await tx.query(
          `INSERT INTO counter_proposals
             (id, tenant_id, approval_request_id, approval_step_id, proposed_by, proposed_due_at,
              proposed_hours, proposed_priority, rationale, status)
           VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, 'OPEN')`,
          [
            tenantId,
            requestId,
            stepId,
            actorMembershipId,
            cp.proposed_due_at ? new Date(cp.proposed_due_at) : null,
            cp.proposed_hours ?? null,
            cp.proposed_priority ?? null,
            cp.rationale,
          ],
        );
        break;
      }
      case "REQUEST_ADJUSTMENT":
        newStepStatus = "COUNTER_PROPOSED";
        newRequestStatus = "COUNTER_PROPOSED";
        newTaskStatus = "COUNTER_PROPOSED";
        break;
      default:
        throw new DomainError("VALIDATION_ERROR", "Үйлдлийн төрөл дэмжигдэхгүй байна.");
    }

    // Append-only action history (SR-07): never updated or deleted afterwards.
    await tx.query(
      `INSERT INTO approval_actions
         (id, tenant_id, approval_request_id, approval_step_id, action_type, actor_membership_id,
          acted_on_behalf_of_id, reason, workload_snapshot_json, metadata_json)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb)`,
      [
        tenantId,
        requestId,
        stepId,
        input.action_type,
        actorMembershipId,
        actedOnBehalfOf,
        input.reason ?? null,
        JSON.stringify(snapshot),
        JSON.stringify({ matched_rule_code: step.matched_rule_code }),
      ],
    );

    await tx.query(
      `UPDATE approval_steps
          SET status = $2::approval_step_status, decided_at = now()
        WHERE tenant_id = $1 AND id = $3`,
      [tenantId, newStepStatus, stepId],
    );

    // Step terminal → request resolves; non-terminal (delegation) keeps it open.
    const requestTerminal = newRequestStatus === "APPROVED" || newRequestStatus === "REJECTED";
    if (requestTerminal) {
      await tx.query(
        `UPDATE approval_requests
            SET status = $2::approval_request_status, resolved_at = now(), version = version + 1
          WHERE tenant_id = $1 AND id = $3 AND version = $4`,
        [tenantId, newRequestStatus, requestId, step.request_version],
      );
    } else {
      await tx.query(
        `UPDATE approval_requests
            SET status = $2::approval_request_status, version = version + 1
          WHERE tenant_id = $1 AND id = $3 AND version = $4`,
        [tenantId, newRequestStatus, requestId, step.request_version],
      );
    }

    // Status rollup: assignee → target → task (worst status wins).
    // APPROVE with distribution creates assignees per the distribution plan
    // (TC-TGT-02: SELECT_MEMBERS with explicit hours; ALL_MEMBERS even split).
    const dist = "distribution" in input ? input.distribution : undefined;
    if (newTaskStatus === "APPROVED" && step.task_id && dist?.mode === "SELECT_MEMBERS" && dist.members?.length) {
      const targetRow = (await tx.query<{ effective_due_at: Date; effective_priority: string }>(
        "SELECT effective_due_at, effective_priority::text AS effective_priority FROM task_targets WHERE tenant_id = $1 AND id = $2",
        [tenantId, step.task_target_id!],
      )).rows[0];
      for (const m of dist.members) {
        const unitRes = await tx.query<{ org_unit_id: string | null }>(
          `SELECT p.org_unit_id FROM position_assignments pa
             JOIN positions p ON p.id = pa.position_id AND p.tenant_id = pa.tenant_id
            WHERE p.tenant_id = $1 AND pa.membership_id = $2 AND pa.effective_to IS NULL
            ORDER BY pa.is_primary DESC LIMIT 1`,
          [tenantId, m.membership_id],
        );
        await tx.query(
          `INSERT INTO task_assignees
             (id, tenant_id, task_id, task_target_id, assignee_membership_id, status,
              allocated_hours, logged_hours_total, progress_pct, effective_due_at,
              effective_priority, assigned_unit_id)
           VALUES (gen_random_uuid(), $1, $2, $3, $4, 'APPROVED', $5, 0, 0, $6, $7, $8)
           ON CONFLICT (task_id, assignee_membership_id) DO NOTHING`,
          [
            tenantId,
            step.task_id,
            step.task_target_id!,
            m.membership_id,
            m.hours,
            targetRow?.effective_due_at ?? new Date(),
            targetRow?.effective_priority ?? "MEDIUM",
            unitRes.rows[0]?.org_unit_id ?? null,
          ],
        );
      }
    }
    if (newTaskStatus && step.task_id) {
      await this.rollupTaskStatus(tenantId, step.task_target_id!, step.task_id, newTaskStatus, actorMembershipId, tx, dist);
    }

    // GROUP membership request: approval activates the working-group membership (TC-DEV07).
    if (step.subject_kind === "GROUP" && newRequestStatus === "APPROVED") {
      await tx.query(
        `UPDATE working_group_members
            SET approval_status = 'APPROVED', joined_at = now()
          WHERE tenant_id = $1 AND approval_req_id = $2`,
        [tenantId, requestId],
      );
    }

    // Transactional outbox (ADR-008): event written in the same transaction.
    await tx.query(
      `INSERT INTO outbox_events (id, tenant_id, event_type, aggregate_type, aggregate_id, payload)
       VALUES (gen_random_uuid(), $1, 'approval.decided', 'approval_request', $2, $3::jsonb)`,
      [
        tenantId,
        requestId,
        JSON.stringify({
          action_type: input.action_type,
          step_id: stepId,
          actor_membership_id: actorMembershipId,
          acted_on_behalf_of_id: actedOnBehalfOf,
          request_status: newRequestStatus,
          step_status: newStepStatus,
          workload_snapshot: snapshot,
        }),
      ],
    );

    await this.audit.recordFromContext(tx, {
      tenantId,
      action: `approval.${input.action_type.toLowerCase()}`,
      entityType: "approval_request",
      entityId: requestId,
      before: { request_status: step.request_status, step_status: step.status },
      after: {
        request_status: newRequestStatus,
        step_status: newStepStatus,
        task_status: newTaskStatus,
        acted_on_behalf_of_id: actedOnBehalfOf,
      },
      reason: "reason" in input ? (input.reason ?? null) : null,
    });
    return {
      data: {
        approval_request_id: requestId,
        request_status: newRequestStatus,
        step_status: newStepStatus,
        workload_snapshot: snapshot,
      },
    };
  }

  // Requester accepts or rejects an OPEN counter-proposal on their request.
  async respondCounter(
    req: AuthenticatedRequestLike,
    requestId: string,
    input: RespondCounterInput,
  ): Promise<Record<string, unknown>> {
    const { tenantId, membershipId } = req.user;
    return this.tenantContext.runInTenant(tenantId, (tx) =>
      this.respondCounterInTx(tenantId, membershipId, requestId, input, tx),
    );
  }

  private async respondCounterInTx(
    tenantId: string,
    requesterMembershipId: string,
    requestId: string,
    input: RespondCounterInput,
    tx: QueryableClient,
  ): Promise<Record<string, unknown>> {
    const requestRes = await tx.query<{
      id: string;
      status: string;
      submitted_by: string;
      version: number;
      task_target_id: string | null;
      task_id: string | null;
      task_version: number | null;
    }>(
      `SELECT r.id, r.status::text AS status, r.submitted_by, r.version, r.task_target_id,
              t.id AS task_id, t.version AS task_version
         FROM approval_requests r
    LEFT JOIN task_targets tt ON tt.tenant_id = r.tenant_id AND tt.id = r.task_target_id
    LEFT JOIN tasks t ON t.tenant_id = r.tenant_id AND t.id = tt.task_id
        WHERE r.tenant_id = $1 AND r.id = $2`,
      [tenantId, requestId],
    );
    const request = requestRes.rows[0];
    if (!request) throw new DomainError("NOT_FOUND", "Батлах хүсэлт олдсонгүй.");
    if (request.submitted_by !== requesterMembershipId) {
      throw new DomainError("FORBIDDEN", "Зөвхөн хүсэлт өгсөн хүн хариу өгнө.");
    }
    if (request.status !== "COUNTER_PROPOSED") {
      throw new DomainError("INVALID_STATE_TRANSITION", "Тохируулгын санал байхгүй хүсэлт байна.", {
        request_status: request.status,
      },
      );
    }

    const openRes = await tx.query<{ id: string; status: string }>(
      `SELECT id, status FROM counter_proposals
        WHERE tenant_id = $1 AND approval_request_id = $2 AND status = 'OPEN'
        ORDER BY created_at DESC
        LIMIT 1`,
      [tenantId, requestId],
    );
    const proposal = openRes.rows[0];
    if (!proposal) throw new DomainError("NOT_FOUND", "Нээлттэй тохируулгын санал олдсонгүй.");

    const accepted = input.action_type === "ACCEPT_COUNTER";
    await tx.query(
      `UPDATE counter_proposals
          SET status = $2, responded_by = $3, responded_at = now()
        WHERE tenant_id = $1 AND id = $4`,
      [tenantId, accepted ? "ACCEPTED" : "REJECTED", requesterMembershipId, proposal.id],
    );

    // Accept: requester updates due/hours on the assignee, then the manager re-approves
    // the refreshed plan (approval-policy-engine §Төлөвийн нэгтгэл). Until then the
    // request goes back to PENDING for the manager's next decision.
    const newRequestStatus = "PENDING";
    await tx.query(
      `UPDATE approval_requests
          SET status = $2::approval_request_status, version = version + 1
        WHERE tenant_id = $1 AND id = $3 AND version = $4`,
      [tenantId, newRequestStatus, requestId, request.version],
    );

    const stepRes = await tx.query<{ id: string; version: number }>(
      `SELECT id, version FROM approval_steps
        WHERE tenant_id = $1 AND approval_request_id = $2 AND status = 'COUNTER_PROPOSED'
        ORDER BY step_order DESC LIMIT 1`,
      [tenantId, requestId],
    );
    const step = stepRes.rows[0];
    if (step) {
      await tx.query(
        `UPDATE approval_steps SET status = 'PENDING', version = version + 1
          WHERE tenant_id = $1 AND id = $2`,
        [tenantId, step.id],
      );
    }

    await tx.query(
      `INSERT INTO approval_actions
         (id, tenant_id, approval_request_id, approval_step_id, action_type, actor_membership_id, reason, metadata_json)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [
        tenantId,
        requestId,
        step?.id ?? null,
        input.action_type,
        requesterMembershipId,
        input.reason ?? null,
        JSON.stringify({ counter_proposal_id: proposal.id }),
      ],
    );

    await tx.query(
      `INSERT INTO outbox_events (id, tenant_id, event_type, aggregate_type, aggregate_id, payload)
       VALUES (gen_random_uuid(), $1, 'approval.counter_responded', 'approval_request', $2, $3::jsonb)`,
      [
        tenantId,
        requestId,
        JSON.stringify({ action_type: input.action_type, counter_proposal_id: proposal.id }),
      ],
    );

    await this.audit.recordFromContext(tx, {
      tenantId,
      action: accepted ? "approval.counter_accepted" : "approval.counter_rejected",
      entityType: "approval_request",
      entityId: requestId,
      after: { counter_proposal_id: proposal.id, counter_status: accepted ? "ACCEPTED" : "REJECTED" },
      reason: input.reason ?? null,
    });
    return { data: { approval_request_id: requestId, request_status: newRequestStatus, counter_status: accepted ? "ACCEPTED" : "REJECTED" } };
  }

  // Rollup assignee → target → task in order; every write is status-only.
  private async rollupTaskStatus(
    tenantId: string,
    taskTargetId: string,
    taskId: string,
    decidedStatus: string,
    actorMembershipId: string,
    tx: QueryableClient,
    dist?: { mode: string; members?: { membership_id: string; hours: number }[] | null; sub_unit_id?: string | null } | null,
  ): Promise<void> {
    // Distributed approve: assignees already created above; still roll statuses up.
    const distributed = decidedStatus === "APPROVED" && dist?.mode === "SELECT_MEMBERS" && !!dist.members?.length;
    // SR-14 gate lifts on APPROVE: create the assignee row now (target was PERSON with one membership)
    if (decidedStatus === "APPROVED") {
      const target = await tx.query<{ target_type: string; target_membership_id: string | null }>(
        `SELECT target_type::text AS target_type, target_membership_id FROM task_targets
          WHERE tenant_id = $1 AND id = $2`,
        [tenantId, taskTargetId],
      );
      const t = target.rows[0];
      if (t?.target_type === "PERSON" && t.target_membership_id) {
        const existing = await tx.query(
          "SELECT 1 FROM task_assignees WHERE tenant_id = $1 AND task_id = $2 AND assignee_membership_id = $3",
          [tenantId, taskId, t.target_membership_id],
        );
        if (existing.rows.length === 0) {
          await tx.query(
            `INSERT INTO task_assignees
               (id, tenant_id, task_id, task_target_id, assignee_membership_id, status,
                allocated_hours, effective_due_at, effective_priority, assigned_unit_id)
             SELECT gen_random_uuid(), $1, $2, $3, $4, 'APPROVED',
                    tt.requested_hours, tt.effective_due_at, tt.effective_priority,
                    (SELECT p.org_unit_id FROM positions p
                      JOIN position_assignments pa ON pa.position_id = p.id AND pa.tenant_id = p.tenant_id
                     WHERE p.tenant_id = $1 AND pa.membership_id = $4 AND pa.effective_to IS NULL LIMIT 1)
               FROM task_targets tt WHERE tt.tenant_id = $1 AND tt.id = $3`,
            [tenantId, taskId, taskTargetId, t.target_membership_id],
          );
        }
      }
    }

    // assignee row: single assignee for PERSON target
    const assigneeRes = await tx.query<{ id: string; status: string; version: number }>(
      `SELECT id, status::text AS status, version FROM task_assignees
        WHERE tenant_id = $1 AND task_target_id = $2`,
      [tenantId, taskTargetId],
    );
    const assignee = assigneeRes.rows[0];
    if (assignee && !distributed) {
      await tx.query(
        `UPDATE task_assignees SET status = $2::task_status, version = version + 1
          WHERE tenant_id = $1 AND id = $3 AND version = $4`,
        [tenantId, decidedStatus, assignee.id, assignee.version],
      );
      await tx.query(
        `INSERT INTO task_status_history (id, tenant_id, task_assignee_id, from_status, to_status, changed_by)
         VALUES (gen_random_uuid(), $1, $2, $3::task_status, $4::task_status, $5)`,
        [tenantId, assignee.id, assignee.status, decidedStatus, actorMembershipId],
      );
    }

    // target status = worst of its assignees (falls back to the decided status when none yet)
    const targetStatuses = await tx.query<{ status: string }>(
      "SELECT status::text AS status FROM task_assignees WHERE tenant_id = $1 AND task_target_id = $2",
      [tenantId, taskTargetId],
    );
    const newTargetStatus = targetStatuses.rows.length
      ? worstStatus(targetStatuses.rows.map((r) => r.status))
      : decidedStatus;
    await tx.query(
      `UPDATE task_targets SET status = $2::task_status, version = version + 1
        WHERE tenant_id = $1 AND id = $3`,
      [tenantId, newTargetStatus, taskTargetId],
    );

    // task status = worst across all targets
    const targetStatusRes = await tx.query<{ status: string }>(
      "SELECT status::text AS status FROM task_targets WHERE tenant_id = $1 AND task_id = $2",
      [tenantId, taskId],
    );
    const newTaskStatus = worstStatus(targetStatusRes.rows.map((r) => r.status));
    await tx.query(
      `UPDATE tasks SET status = $2::task_status, version = version + 1
        WHERE tenant_id = $1 AND id = $3`,
      [tenantId, newTaskStatus, taskId],
    );
  }
}
