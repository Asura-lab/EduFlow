import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { TASK_PRIORITIES } from "@eduflow/shared";
import { JwtGuard, AuthenticatedRequest } from "../identity/jwt.guard.js";
import { RequirePermissions } from "../identity/roles.decorator.js";
import { ZodValidationPipe } from "../../common/validation.pipe.js";
import { WorkloadService } from "./workload.service.js";
import {
  updateProfileSchema,
  createBaseDutySchema,
  createLeaveSchema,
  updateLeaveSchema,
  createCalendarSchema,
  createHolidaySchema,
  createIntervalSchema,
} from "./workload.schemas.js";

// api-specification.md §2.7: preview before task create / approval decide (no DB writes).
export const workloadPreviewSchema = z.object({
  membership_id: z.string().uuid(),
  hours: z.number().positive(),
  due_at: z.string().datetime(),
  priority: z.enum(TASK_PRIORITIES).default("MEDIUM"),
});
export type WorkloadPreviewInput = z.infer<typeof workloadPreviewSchema>;

// Workload endpoints per api-specification.md §2.7. Visibility filtering in service.
@Controller("workload")
@UseGuards(JwtGuard)
export class WorkloadController {
  constructor(@Inject(WorkloadService) private readonly workload: WorkloadService) {}

  @Post("preview")
  @RequirePermissions("task:create", "approval:decide")
  preview(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(workloadPreviewSchema)) body: WorkloadPreviewInput,
  ) {
    return this.workload.preview(req.user.tenantId, body.membership_id, {
      hours: body.hours,
      dueAt: body.due_at,
      priority: body.priority,
    });
  }

  @Get("me")
  @RequirePermissions("workload:read_self")
  me(@Req() req: AuthenticatedRequest) {
    return this.workload.myWeeks(req.user.tenantId, req.user.membershipId);
  }

  @Get("members/:membershipId")
  @RequirePermissions("workload:read_team", "workload:read_org")
  member(@Req() req: AuthenticatedRequest, @Param("membershipId") membershipId: string) {
    return this.workload.memberWeeks(req.user.tenantId, req.user.membershipId, membershipId);
  }

  @Get("heatmap")
  @RequirePermissions("workload:read_team", "workload:read_org")
  heatmap(@Req() req: AuthenticatedRequest, @Query("unit_id") unitId?: string, @Query("weeks") weeks?: string) {
    const isOrgViewer = req.user.roles.some((r) => ["EXECUTIVE", "TENANT_ADMIN", "TENANT_OWNER"].includes(r));
    return this.workload.heatmap(req.user.tenantId, req.user.membershipId, unitId ?? null, weeks ? Number(weeks) : 6, isOrgViewer);
  }

  // ---- S02: capacity sources ----
  @Get("profiles/:membershipId")
  @RequirePermissions("duty:read")
  getProfile(@Req() req: AuthenticatedRequest, @Param("membershipId") membershipId: string) {
    return this.workload.getProfile(req.user.tenantId, req.user.membershipId, membershipId);
  }

  @Put("profiles/:membershipId")
  @RequirePermissions("duty:write")
  updateProfile(
    @Req() req: AuthenticatedRequest,
    @Param("membershipId") membershipId: string,
    @Body(new ZodValidationPipe(updateProfileSchema)) body: unknown,
  ) {
    return this.workload.updateProfile(req.user.tenantId, req.user.membershipId, membershipId, body as never);
  }

  @Get("base-duties")
  @RequirePermissions("duty:read")
  listBaseDuties(@Req() req: AuthenticatedRequest, @Query("membership_id") membershipId?: string) {
    return this.workload.listBaseDuties(req.user.tenantId, req.user.membershipId, membershipId ?? req.user.membershipId);
  }

  @Post("base-duties")
  @RequirePermissions("duty:write")
  createBaseDuty(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(createBaseDutySchema)) body: unknown,
  ) {
    return this.workload.createBaseDuty(req.user.tenantId, req.user.membershipId, body as never);
  }

  @Delete("base-duties/:id")
  @RequirePermissions("duty:write")
  deleteBaseDuty(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.workload.deleteBaseDuty(req.user.tenantId, req.user.membershipId, id);
  }

  @Get("leaves")
  @RequirePermissions("leave:read")
  listLeaves(@Req() req: AuthenticatedRequest, @Query("membership_id") membershipId?: string) {
    return this.workload.listLeaves(req.user.tenantId, req.user.membershipId, membershipId ?? req.user.membershipId);
  }

  @Post("leaves")
  @RequirePermissions("leave:write")
  createLeave(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(createLeaveSchema)) body: unknown,
  ) {
    return this.workload.createLeave(req.user.tenantId, req.user.membershipId, body as never);
  }

  @Patch("leaves/:id")
  @RequirePermissions("leave:approve")
  updateLeave(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(updateLeaveSchema)) body: unknown,
  ) {
    return this.workload.updateLeave(req.user.tenantId, req.user.membershipId, id, body as never);
  }

  @Post("intervals")
  @RequirePermissions("duty:write")
  createInterval(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(createIntervalSchema)) body: unknown,
  ) {
    return this.workload.createInterval(req.user.tenantId, req.user.membershipId, body as never);
  }

  @Post("intervals/:id/confirm")
  @RequirePermissions("duty:write")
  confirmInterval(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.workload.confirmInterval(req.user.tenantId, req.user.membershipId, id);
  }
}

// Calendars (api-specification.md §2.7: GET/POST /calendars, POST /calendars/:id/holidays)
@Controller("calendars")
@UseGuards(JwtGuard)
export class CalendarsController {
  constructor(@Inject(WorkloadService) private readonly workload: WorkloadService) {}

  @Get()
  @RequirePermissions("tenant:read")
  listCalendars(@Req() req: AuthenticatedRequest) {
    return this.workload.listCalendars(req.user.tenantId);
  }

  @Post()
  @RequirePermissions("tenant:update")
  createCalendar(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(createCalendarSchema)) body: unknown,
  ) {
    return this.workload.createCalendar(req.user.tenantId, body as never);
  }

  @Post(":id/holidays")
  @RequirePermissions("tenant:update")
  createHoliday(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(createHolidaySchema)) body: unknown,
  ) {
    return this.workload.createHoliday(req.user.tenantId, id, body as never);
  }
}
