import { z } from "zod";

// Work profiles (api-specification.md §2.7: GET/PUT /workload/profiles/:membershipId)
export const updateProfileSchema = z.object({
  calendar_id: z.string().uuid().nullish(),
  weekly_contract_hours: z.number().positive().max(80).nullish(),
  max_concurrent_tasks: z.number().int().min(1).max(50).nullish(),
});
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

// Base duties (GET/POST/DELETE /workload/base-duties)
export const createBaseDutySchema = z.object({
  membership_id: z.string().uuid(),
  title: z.string().min(1).max(200),
  duty_type: z.string().min(1).max(40),
  hours_per_week: z.number().positive().max(80),
  effective_from: z.string().date(),
  effective_to: z.string().date().nullish(),
  notes: z.string().max(4000).nullish(),
});
export type CreateBaseDutyInput = z.infer<typeof createBaseDutySchema>;

// Leaves (GET/POST/PATCH /workload/leaves)
export const createLeaveSchema = z.object({
  membership_id: z.string().uuid(),
  leave_type: z.string().min(1).max(40),
  start_date: z.string().date(),
  end_date: z.string().date(),
  hours_per_day: z.number().positive().max(24).nullish(),
  note: z.string().max(4000).nullish(),
});
export type CreateLeaveInput = z.infer<typeof createLeaveSchema>;

export const updateLeaveSchema = z.object({
  status: z.enum(["PENDING", "APPROVED", "REJECTED", "CANCELLED"]),
});
export type UpdateLeaveInput = z.infer<typeof updateLeaveSchema>;

// Calendars + holidays (GET/POST /calendars, POST /calendars/:id/holidays)
export const createCalendarSchema = z.object({
  name: z.string().min(1).max(120),
  workdays_mask: z.number().int().min(0).max(127).default(31),
  work_start_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default("09:00"),
  work_end_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default("18:00"),
  hours_per_day: z.number().positive().max(24).default(8),
  is_default: z.boolean().default(false),
});
export type CreateCalendarInput = z.infer<typeof createCalendarSchema>;

export const createHolidaySchema = z.object({
  holiday_date: z.string().date(),
  name: z.string().min(1).max(150),
  hours_off: z.number().min(0).max(24).default(8),
});
export type CreateHolidayInput = z.infer<typeof createHolidaySchema>;

// Work intervals (POST /workload/intervals, POST /workload/intervals/:id/confirm)
export const createIntervalSchema = z.object({
  membership_id: z.string().uuid(),
  kind: z.enum(["WORK", "TEACHING", "PREP", "MEETING", "OTHER"]),
  starts_at: z.string().datetime(),
  ends_at: z.string().datetime(),
  source_ref: z.string().min(1).max(300),
});
export type CreateIntervalInput = z.infer<typeof createIntervalSchema>;
