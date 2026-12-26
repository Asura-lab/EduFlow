import { z } from "zod";
import { TASK_PRIORITIES, TASK_TARGET_TYPES, ASSIGNMENT_KINDS } from "@eduflow/shared";

// Task creation per api-specification.md §3.1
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

export const updateTaskSchema = z.object({
  title: z.string().min(1).max(250).nullish(),
  description: z.string().max(10000).nullish(),
  estimated_hours: z.number().positive().max(999).nullish(),
  due_at: z.string().datetime().nullish(),
  checklists: z.array(z.object({ title: z.string().min(1).max(250) })).default([]),
});
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

export const checklistToggleSchema = z.object({
  is_done: z.boolean(),
});
export type ChecklistToggleInput = z.infer<typeof checklistToggleSchema>;

export const timeLogSchema = z.object({
  work_date: z.string().date(),
  hours: z.number().positive().max(24),
  note: z.string().max(2000).nullish(),
});
export type TimeLogInput = z.infer<typeof timeLogSchema>;

export const progressSchema = z.object({
  progress_pct: z.number().int().min(0).max(100).nullish(),
  status: z.enum(["IN_PROGRESS", "BLOCKED", "IN_REVIEW"]).nullish(),
  blocked_reason: z.string().max(2000).nullish(),
});
export type ProgressInput = z.infer<typeof progressSchema>;

export const reviewSchema = z.object({
  action: z.enum(["APPROVE_COMPLETION", "REQUEST_CHANGES"]),
  reason: z.string().max(4000).nullish(),
});
export type ReviewInput = z.infer<typeof reviewSchema>;
