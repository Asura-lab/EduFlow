// Shared domain enums & schemas (source of truth: docs/03-architecture/database-schema.md)
import { z } from "zod";

export const TASK_STATUSES = [
  "DRAFT",
  "PENDING_APPROVAL",
  "COUNTER_PROPOSED",
  "REJECTED",
  "CANCELLED",
  "APPROVED",
  "IN_PROGRESS",
  "BLOCKED",
  "IN_REVIEW",
  "CHANGES_REQUESTED",
  "COMPLETED",
  "ARCHIVED",
] as const;

export const TASK_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;

export const APPROVAL_ACTION_TYPES = [
  "APPROVE",
  "REJECT",
  "ACKNOWLEDGE_DISPATCH",
  "REQUEST_ADJUSTMENT",
  "DELEGATE",
  "COUNTER_PROPOSE",
  "ACCEPT_COUNTER",
  "REJECT_COUNTER",
  "ESCALATE",
  "OVERRIDE_APPROVE",
  "OVERRIDE_REJECT",
  "REQUEST_INFO",
  "PROVIDE_INFO",
  "WITHDRAW",
] as const;

export const WORKLOAD_BANDS = [
  "UNDERLOADED",
  "AVAILABLE",
  "OPTIMAL",
  "WARNING",
  "OVERLOADED",
  "NO_CAPACITY",
] as const;

export const VISIBILITY_MODES = ["BAND_ONLY", "PERCENT_ONLY", "FULL_TRANSPARENT"] as const;

export const ErrorCodes = {
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  TOKEN_EXPIRED: 401,
  FORBIDDEN: 403,
  TENANT_MISMATCH: 403,
  NOT_ASSIGNED_APPROVER: 403,
  DIRECTIVE_DOWNWARD_ONLY: 403,
  INDEPENDENT_BODY_PROTECTED: 403,
  INDEPENDENT_BODY_NO_OVERRIDE: 403,
  NOT_FOUND: 404,
  VERSION_CONFLICT: 409,
  DELEGATION_OVERLAP: 409,
  INVALID_STATE_TRANSITION: 409,
  ROOM_TIME_CONFLICT: 409,
  TIME_CONFLICT: 409,
  ORG_CYCLE_DETECTED: 422,
  OVERLOAD_HARD_BLOCKED: 422,
  OVERLOAD_REASON_REQUIRED: 422,
  POLICY_BLOCKED: 422,
  DIRECTIVE_CANNOT_BE_REJECTED: 422,
  DATA_INCOMPLETE: 422,
  DISTRIBUTION_REQUIRED: 422,
  NO_CAPACITY: 422,
  RATE_LIMITED: 429,
} as const;

export type ErrorCode = keyof typeof ErrorCodes;

export class DomainError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "DomainError";
  }

  get httpStatus(): number {
    return ErrorCodes[this.code];
  }
}

export const TASK_TARGET_TYPES = ["PERSON", "ORG_UNIT", "WORKING_GROUP"] as const;
export const ASSIGNMENT_KINDS = ["DIRECTIVE", "REQUEST"] as const;

export const createTaskSchema = z.object({
  mode: z.enum(["DRAFT", "SUBMIT"]).default("DRAFT"),
  title: z.string().min(1).max(250),
  description: z.string().max(10000).nullish(),
  category_id: z.string().uuid().nullish(),
  priority: z.enum(TASK_PRIORITIES).default("MEDIUM"),
  start_at: z.string().datetime().nullish(),
  due_at: z.string().datetime(),
  estimated_hours: z.number().positive().max(999).nullish(),
  estimate_basis: z.string().max(2000).nullish(),
  expected_result: z.string().max(2000).nullish(),
  is_private: z.boolean().default(false),
  assignment_kind: z.enum(ASSIGNMENT_KINDS).default("REQUEST"),
  directive_ref_no: z.string().max(60).nullish(),
  targets: z
    .array(
      z.object({
        target_type: z.enum(TASK_TARGET_TYPES),
        membership_id: z.string().uuid().nullish(),
        org_unit_id: z.string().uuid().nullish(),
        working_group_id: z.string().uuid().nullish(),
        requested_hours: z.number().positive().nullish(),
      }),
    )
    .min(1),
  checklists: z.array(z.object({ title: z.string().min(1).max(250) })).default([]),
});

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
