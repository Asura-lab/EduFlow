import { z } from "zod";
import { TASK_PRIORITIES } from "@eduflow/shared";

// ORG_UNIT/WORKING_GROUP target distribution on approve (api-spec §2.6).
// SELECT_MEMBERS: explicit member hours; ALL_MEMBERS: even split; others Phase 2.
export const distributionSchema = z.object({
  mode: z.enum(["SELECT_MEMBERS", "ALL_MEMBERS", "LEADER_SELF", "FORWARD_TO_SUBUNIT"]),
  members: z
    .array(z.object({ membership_id: z.string().uuid(), hours: z.number().positive() }))
    .nullish(),
  sub_unit_id: z.string().uuid().nullish(),
});
export type DistributionInput = z.infer<typeof distributionSchema>;

// REQUEST flow: manager can approve, reject, delegate, or counter-propose (api-spec §2.6)
export const requestActionSchema = z.object({
  action_type: z.enum(["APPROVE", "REJECT", "DELEGATE", "COUNTER_PROPOSE"]),
  version: z.number().int().positive(),
  delegate_to_membership_id: z.string().uuid().nullish(),
  reason: z.string().max(4000).nullish(),
  counter_proposal: z
    .object({
      proposed_due_at: z.string().datetime().nullish(),
      proposed_hours: z.number().positive().nullish(),
      proposed_priority: z.enum(TASK_PRIORITIES).nullish(),
      rationale: z.string().min(1).max(4000),
    })
    .nullish(),
});

// DIRECTIVE flow: dispatch acknowledgement, delegation, or adjustment request (no REJECT)
export const directiveActionSchema = z.object({
  action_type: z.enum(["ACKNOWLEDGE_DISPATCH", "DELEGATE", "REQUEST_ADJUSTMENT"]),
  version: z.number().int().positive(),
  delegate_to_membership_id: z.string().uuid().nullish(),
  reason: z.string().max(4000).nullish(),
});

export const decideActionSchema = z
  .object({
    action_type: z.enum(["APPROVE", "REJECT", "DELEGATE", "COUNTER_PROPOSE", "ACKNOWLEDGE_DISPATCH", "REQUEST_ADJUSTMENT"]),
    version: z.number().int().positive(),
    delegate_to_membership_id: z.string().uuid().nullish(),
    reason: z.string().max(4000).nullish(),
    counter_proposal: z
      .object({
        proposed_due_at: z.string().datetime().nullish(),
        proposed_hours: z.number().positive().nullish(),
        proposed_priority: z.enum(TASK_PRIORITIES).nullish(),
        rationale: z.string().min(1).max(4000),
      })
      .nullish(),
    distribution: distributionSchema.nullish(),
  })
  .superRefine((v, ctx) => {
    if (v.action_type === "COUNTER_PROPOSE" && !v.counter_proposal) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["counter_proposal"], message: "required" });
    }
  });
export type DecideActionInput = z.infer<typeof decideActionSchema>;

export const respondCounterSchema = z.object({
  action_type: z.enum(["ACCEPT_COUNTER", "REJECT_COUNTER"]),
  reason: z.string().max(4000).nullish(),
});
export type RespondCounterInput = z.infer<typeof respondCounterSchema>;

// Overload explanations must be at least 15 chars (approval-policy-engine §1)
export const MIN_OVERLOAD_REASON_LENGTH = 15;
