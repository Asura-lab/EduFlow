import { Controller, Get, Inject, Query, Req, UseGuards } from "@nestjs/common";
import { JwtGuard, AuthenticatedRequest } from "../identity/jwt.guard.js";
import { RequirePermissions } from "../identity/roles.decorator.js";
import { ReportsService } from "./reports.service.js";

// PRD §4: monthly/quarterly reports in Asia/Ulaanbaatar, source-record traceable.
@Controller("reports")
@UseGuards(JwtGuard)
export class ReportsController {
  constructor(@Inject(ReportsService) private readonly reports: ReportsService) {}

  @Get("performance")
  @RequirePermissions("report:read_self", "report:read_team", "report:read_org")
  performance(
    @Req() req: AuthenticatedRequest,
    @Query("from") from: string,
    @Query("to") to: string,
    @Query("membership_id") membershipId?: string,
    @Query("unit_id") unitId?: string,
  ) {
    return this.reports.performance(req.user, {
      from,
      to,
      membershipId: membershipId ?? null,
      unitId: unitId ?? null,
    });
  }
}
