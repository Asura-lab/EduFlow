import { z } from "zod";

export const createUnitSchema = z.object({
  code: z.string().max(50).nullish(),
  name: z.string().min(1).max(200),
  unit_type_id: z.string().uuid(),
  parent_id: z.string().uuid().nullish(),
  head_position_id: z.string().uuid().nullish(),
  sort_order: z.number().int().default(0),
});
export type CreateUnitInput = z.infer<typeof createUnitSchema>;

export const moveUnitSchema = z.object({
  new_parent_id: z.string().uuid().nullish(),
});
export type MoveUnitInput = z.infer<typeof moveUnitSchema>;

export const createPositionSchema = z.object({
  org_unit_id: z.string().uuid(),
  code: z.string().max(50).nullish(),
  title: z.string().min(1).max(150),
  rank_level: z.number().int().min(0).max(100).default(10),
  is_managerial: z.boolean().default(false),
});
export type CreatePositionInput = z.infer<typeof createPositionSchema>;

export const assignPositionSchema = z.object({
  membership_id: z.string().uuid(),
  position_id: z.string().uuid(),
  is_primary: z.boolean().default(true),
  fte_ratio: z.number().min(0.01).max(1).default(1),
  effective_from: z.string().date(),
  effective_to: z.string().date().nullish(),
});
export type AssignPositionInput = z.infer<typeof assignPositionSchema>;

export const reportingLineSchema = z.object({
  subordinate_membership_id: z.string().uuid(),
  subordinate_position_id: z.string().uuid().nullish(),
  manager_membership_id: z.string().uuid().nullish(),
  manager_position_id: z.string().uuid().nullish(),
  line_type: z.enum(["PRIMARY", "MATRIX"]).default("PRIMARY"),
  effective_from: z.string().date(),
  effective_to: z.string().date().nullish(),
});
export type ReportingLineInput = z.infer<typeof reportingLineSchema>;
