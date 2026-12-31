import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Req, UseGuards } from "@nestjs/common";
import { JwtGuard, AuthenticatedRequest } from "../identity/jwt.guard.js";
import { RequirePermissions } from "../identity/roles.decorator.js";
import { ZodValidationPipe } from "../../common/validation.pipe.js";
import { OrgService } from "./org.service.js";
import { createUnitSchema, moveUnitSchema, createPositionSchema, assignPositionSchema, reportingLineSchema, createGroupSchema, updateGroupSchema, createGroupLinkSchema, updateGroupLinkSchema } from "./org.schemas.js";

// All routes require auth; org:* permissions per api-specification.md §2.3.
@Controller("org")
@UseGuards(JwtGuard)
export class OrgController {
  constructor(@Inject(OrgService) private readonly org: OrgService) {}

  @Get("unit-types")
  @RequirePermissions("org:read")
  listUnitTypes(@Req() req: AuthenticatedRequest) {
    return this.org.listUnitTypes(req.user.tenantId);
  }

  @Post("unit-types")
  @RequirePermissions("org:write")
  createUnitType(
    @Req() req: AuthenticatedRequest,
    @Body() body: { code: string; name: string; default_level?: number },
  ) {
    return this.org.createUnitType(req.user.tenantId, body.code, body.name, body.default_level ?? 1);
  }

  @Get("tree")
  @RequirePermissions("org:write")
  getTree(@Req() req: AuthenticatedRequest) {
    return this.org.getTree(req.user.tenantId);
  }

  @Post("units")
  @RequirePermissions("org:write")
  createUnit(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(createUnitSchema)) body: unknown,
  ) {
    return this.org.createUnit(req.user.tenantId, body as never);
  }

  @Patch("units/:id/move")
  @RequirePermissions("org:write")
  moveUnit(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(moveUnitSchema)) body: unknown,
  ) {
    return this.org.moveUnit(req.user.tenantId, id, body as never);
  }

  @Post("units/:id/archive")
  @RequirePermissions("org:write")
  archiveUnit(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.org.archiveUnit(req.user.tenantId, id);
  }

  @Get("units/:id/members")
  @RequirePermissions("org:write")
  listUnitMembers(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.org.listUnitMembers(req.user.tenantId, id);
  }

  @Get("positions")
  @RequirePermissions("org:read")
  listPositions(@Req() req: AuthenticatedRequest) {
    return this.org.listPositions(req.user.tenantId);
  }

  @Post("positions")
  @RequirePermissions("org:write")
  createPosition(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(createPositionSchema)) body: unknown,
  ) {
    return this.org.createPosition(req.user.tenantId, body as never);
  }

  @Post("position-assignments")
  @RequirePermissions("org:assign_position")
  assignPosition(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(assignPositionSchema)) body: unknown,
  ) {
    return this.org.assignPosition(req.user.tenantId, body as never);
  }

  @Get("reporting-lines")
  @RequirePermissions("org:read")
  listReportingLines(@Req() req: AuthenticatedRequest) {
    return this.org.listReportingLines(req.user.tenantId);
  }

  @Post("reporting-lines")
  @RequirePermissions("org:manage_reporting")
  createReportingLine(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(reportingLineSchema)) body: unknown,
  ) {
    return this.org.createReportingLine(req.user.tenantId, body as never);
  }

  @Delete("reporting-lines/:id")
  @RequirePermissions("org:manage_reporting")
  deleteReportingLine(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.org.deleteReportingLine(req.user.tenantId, id);
  }

  @Get("resolve-manager/:membershipId")
  @RequirePermissions("org:read")
  resolveManager(@Req() req: AuthenticatedRequest, @Param("membershipId") membershipId: string) {
    return this.org.resolveManager(req.user.tenantId, membershipId);
  }

  @Post("changes/preview")
  @RequirePermissions("org:write")
  previewChanges(@Req() req: AuthenticatedRequest, @Body() body: { version: number; changes: unknown[] }) {
    return this.org.previewChanges(req.user.tenantId, body.version, body.changes ?? []);
  }

  // Working groups (api-spec: GET/POST /working-groups, PATCH /working-groups/:id)
  @Get("working-groups")
  @RequirePermissions("org:read")
  listGroups(@Req() req: AuthenticatedRequest) {
    return this.org.listGroups(req.user.tenantId);
  }

  @Post("working-groups")
  @RequirePermissions("org:write")
  createGroup(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(createGroupSchema)) body: unknown,
  ) {
    return this.org.createGroup(req.user.tenantId, body as never);
  }

  @Patch("working-groups/:id")
  @RequirePermissions("org:write")
  updateGroup(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(updateGroupSchema)) body: unknown,
  ) {
    return this.org.updateGroup(req.user.tenantId, id, body as never);
  }

  // Group links (api-spec: GET/POST /org/group-links, PATCH /org/group-links/:id)
  @Get("group-links")
  @RequirePermissions("org:read")
  listGroupLinks(@Req() req: AuthenticatedRequest) {
    return this.org.listGroupLinks(req.user.tenantId);
  }

  @Post("group-links")
  @RequirePermissions("org:write")
  createGroupLink(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(createGroupLinkSchema)) body: unknown,
  ) {
    return this.org.createGroupLink(req.user.tenantId, body as never);
  }

  @Patch("group-links/:id")
  @RequirePermissions("org:write")
  updateGroupLink(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(updateGroupLinkSchema)) body: unknown,
  ) {
    return this.org.updateGroupLink(req.user.tenantId, id, body as never);
  }

  @Post("changes/apply")
  @RequirePermissions("org:write")
  applyChanges(
    @Req() req: AuthenticatedRequest,
    @Body() body: { version: number; changes: { client_id: string; operation: string; data: unknown }[] },
  ) {
    return this.org.applyChanges(req.user.tenantId, body.version, body.changes ?? []);
  }
}
