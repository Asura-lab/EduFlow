import { z } from "zod";

export const inviteUserSchema = z.object({
  email: z.string().email().max(255),
  full_name: z.string().min(1).max(150),
  role_codes: z.array(z.string().max(50)).min(1),
});
export type InviteUserInput = z.infer<typeof inviteUserSchema>;

export const updateUserSchema = z.object({
  is_active: z.boolean().nullish(),
  role_codes: z.array(z.string().max(50)).nullish(),
});
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
