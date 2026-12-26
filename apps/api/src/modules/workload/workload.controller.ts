import { Body, Controller, Get, Inject, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { TASK_PRIORITIES } from "@eduflow/shared";
import { JwtGuard, AuthenticatedRequest } from "../identity/jwt.guard.js";
import { RequirePermissions } from "../identity/roles.decorator.js";
import { ZodValidationPipe } from "../../common/validation.pipe.js";
import { WorkloadService } from "./workload.service.js";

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
    return this.workload.heatmap(req.user.tenantId, unitId ?? null, weeks ? Number(weeks) : 6);
  }
}
