import { Body, Controller, Get, Inject, Param, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import { JwtGuard, AuthenticatedRequest } from "../identity/jwt.guard.js";
import { RequirePermissions } from "../identity/roles.decorator.js";
import { ZodValidationPipe } from "../../common/validation.pipe.js";
import { IdempotencyInterceptor } from "../../common/idempotency.interceptor.js";
import { UseInterceptors } from "@nestjs/common";
import { TasksService } from "./tasks.service.js";
import { createTaskSchema, updateTaskSchema, checklistToggleSchema, timeLogSchema, progressSchema, reviewSchema } from "./task.schemas.js";
import { handoverSchema } from "./handover.schemas.js";

// Tasks endpoints per api-specification.md §2.5. SR-14 enforced in service.
@Controller("tasks")
@UseGuards(JwtGuard)
export class TasksController {
  constructor(@Inject(TasksService) private readonly tasks: TasksService) {}

  @Get()
  @RequirePermissions("task:create", "task:update_progress", "task:close", "workload:read_self")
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

  @Patch(":id")
  @RequirePermissions("task:create")
  update(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(updateTaskSchema)) body: unknown,
  ) {
    return this.tasks.update(req.user.tenantId, req.user.membershipId, id, body as never);
  }

  @Post(":id/submit")
  @RequirePermissions("task:create")
  @UseInterceptors(IdempotencyInterceptor)
  submit(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.tasks.submitTask(req.user.tenantId, req.user.membershipId, id);
  }

  // Assignee picker for the task form: any task creator may pick among active
  // members (directory data is not admin-only). Declared before @Get(":id") so
  // the literal wins; the controller route registration order matches this file.
  @Get("assignable-members")
  @RequirePermissions("task:create")
  assignableMembers(@Req() req: AuthenticatedRequest) {
    return this.tasks.assignableMembers(req.user.tenantId);
  }

  // Targets for the task form: active org units and working groups (directory
  // data any task creator may see; no org:read permission needed).
  @Get("assignable-targets")
  @RequirePermissions("task:create")
  assignableTargets(@Req() req: AuthenticatedRequest) {
    return this.tasks.assignableTargets(req.user.tenantId);
  }

  @Get(":id")
  @RequirePermissions("task:create", "task:update_progress", "task:close", "workload:read_self")
  getById(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.tasks.getById(req.user.tenantId, req.user.membershipId, id);
  }

  @Post(":id/cancel")
  @RequirePermissions("task:cancel")
  cancel(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body() body: { reason: string }) {
    return this.tasks.cancel(req.user.tenantId, req.user.membershipId, id, body.reason);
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

  @Patch(":id/checklists/:itemId")
  @RequirePermissions("task:update_progress", "task:create")
  toggleChecklist(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Param("itemId") itemId: string,
    @Body(new ZodValidationPipe(checklistToggleSchema)) body: unknown,
  ) {
    return this.tasks.toggleChecklist(req.user.tenantId, req.user.membershipId, id, itemId, body as never);
  }

  @Post("assignees/:assigneeId/handover")
  @RequirePermissions("task:create", "task:update_progress")
  @UseInterceptors(IdempotencyInterceptor)
  handover(
    @Req() req: AuthenticatedRequest,
    @Param("assigneeId") assigneeId: string,
    @Body(new ZodValidationPipe(handoverSchema)) body: unknown,
  ) {
    return this.tasks.handover(req.user.tenantId, req.user.membershipId, assigneeId, body as never);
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
