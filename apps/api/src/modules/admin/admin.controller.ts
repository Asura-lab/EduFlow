import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import { JwtGuard, AuthenticatedRequest } from "../identity/jwt.guard.js";
import { RequirePermissions } from "../identity/roles.decorator.js";
import { ZodValidationPipe } from "../../common/validation.pipe.js";
import { AdminService } from "./admin.service.js";
import { inviteUserSchema, updateUserSchema } from "./admin.schemas.js";

// S09 admin dashboard APIs. admin:users / admin:settings / audit:read permissions.
@Controller("admin")
@UseGuards(JwtGuard)
export class AdminController {
  constructor(@Inject(AdminService) private readonly admin: AdminService) {}

  @Get("users")
  @RequirePermissions("admin:users")
  listUsers(@Req() req: AuthenticatedRequest, @Query("q") q?: string) {
    return this.admin.listUsers(req.user.tenantId, q);
  }

  @Post("users/invite")
  @RequirePermissions("admin:users")
  inviteUser(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(inviteUserSchema)) body: unknown,
  ) {
    return this.admin.inviteUser(req.user.tenantId, body as never);
  }

  @Patch("users/:membershipId")
  @RequirePermissions("admin:users")
  updateUser(
    @Req() req: AuthenticatedRequest,
    @Param("membershipId") membershipId: string,
    @Body(new ZodValidationPipe(updateUserSchema)) body: unknown,
  ) {
    return this.admin.updateUser(req.user.tenantId, membershipId, body as never);
  }

  @Get("invites")
  @RequirePermissions("admin:users")
  listInvites(@Req() req: AuthenticatedRequest) {
    return this.admin.listInvites(req.user.tenantId);
  }

  @Delete("invites/:id")
  @RequirePermissions("admin:users")
  cancelInvite(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.admin.cancelInvite(req.user.tenantId, id);
  }

  @Get("audit-logs")
  @RequirePermissions("audit:read")
  auditLogs(
    @Req() req: AuthenticatedRequest,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("actor_id") actorId?: string,
  ) {
    return this.admin.listAuditLogs(req.user.tenantId, from, to, actorId);
  }
}
