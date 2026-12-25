import { Body, Controller, Get, Inject, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { JwtGuard, AuthenticatedRequest } from "../identity/jwt.guard.js";
import { RequirePermissions } from "../identity/roles.decorator.js";
import { ZodValidationPipe } from "../../common/validation.pipe.js";
import { TasksService } from "./tasks.service.js";
import { createTaskSchema, timeLogSchema, progressSchema, reviewSchema } from "./task.schemas.js";

// Tasks endpoints per api-specification.md §2.5. SR-14 enforced in service.
@Controller("tasks")
@UseGuards(JwtGuard)
export class TasksController {
  constructor(@Inject(TasksService) private readonly tasks: TasksService) {}

  @Get()
  @RequirePermissions("task:create", "task:update_progress", "task:close")
  list(@Req() req: AuthenticatedRequest, @Query("scope") scope = "created_by_me") {
    return this.tasks.list(req.user.tenantId, req.user.membershipId, scope);
  }

  @Post()
  @RequirePermissions("task:create")
  create(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(createTaskSchema)) body: unknown,
  ) {
    return this.tasks.create(req.user.tenantId, req.user.membershipId, body as never);
  }

  @Get(":id")
  @RequirePermissions("task:create", "task:update_progress", "task:close")
  getById(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.tasks.getById(req.user.tenantId, req.user.membershipId, id);
  }

  @Post(":id/cancel")
  @RequirePermissions("task:cancel")
  cancel(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body() body: { reason: string }) {
    return this.tasks.cancel(req.user.tenantId, id, body.reason);
  }

  @Post("assignees/:assigneeId/time-logs")
  @RequirePermissions("task:update_progress")
  addTimeLog(
    @Req() req: AuthenticatedRequest,
    @Param("assigneeId") assigneeId: string,
    @Body(new ZodValidationPipe(timeLogSchema)) body: unknown,
  ) {
    return this.tasks.addTimeLog(req.user.tenantId, req.user.membershipId, assigneeId, body as never);
  }

  @Post("assignees/:assigneeId/progress")
  @RequirePermissions("task:update_progress")
  updateProgress(
    @Req() req: AuthenticatedRequest,
    @Param("assigneeId") assigneeId: string,
    @Body(new ZodValidationPipe(progressSchema)) body: unknown,
  ) {
    return this.tasks.updateProgress(req.user.tenantId, req.user.membershipId, assigneeId, body as never);
  }

  @Post("assignees/:assigneeId/review")
  @RequirePermissions("task:close")
  review(
    @Req() req: AuthenticatedRequest,
    @Param("assigneeId") assigneeId: string,
    @Body(new ZodValidationPipe(reviewSchema)) body: unknown,
  ) {
    return this.tasks.review(req.user.tenantId, req.user.membershipId, assigneeId, body as never);
  }
}
