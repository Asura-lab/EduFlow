import { z } from "zod";

// S08 handover: requester assigns a new person; remaining hours move,
// old row keeps its own logged hours and closes with transferred_at.
export const handoverSchema = z.object({
  to_membership_id: z.string().uuid(),
  remaining_hours: z.number().positive().max(999),
  due_at: z.string().datetime().nullish(),
  reason: z.string().min(1).max(4000),
});
export type HandoverInput = z.infer<typeof handoverSchema>;
