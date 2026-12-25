import { z } from "zod";
import { TASK_PRIORITIES } from "@eduflow/shared";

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

export const decideActionSchema = z.union([requestActionSchema, directiveActionSchema]);
export type DecideActionInput = z.infer<typeof decideActionSchema>;

export const respondCounterSchema = z.object({
  action_type: z.enum(["ACCEPT_COUNTER", "REJECT_COUNTER"]),
  reason: z.string().max(4000).nullish(),
});
export type RespondCounterInput = z.infer<typeof respondCounterSchema>;

// Overload explanations must be at least 15 chars (approval-policy-engine §1)
export const MIN_OVERLOAD_REASON_LENGTH = 15;
