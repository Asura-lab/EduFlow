import { Body, Controller, Get, Inject, Param, Post, Req, UseGuards, UseInterceptors } from "@nestjs/common";
import { JwtGuard, type AuthenticatedRequest } from "../identity/jwt.guard.js";
import { RequirePermissions } from "../identity/roles.decorator.js";
import { ZodValidationPipe } from "../../common/validation.pipe.js";
import { IdempotencyInterceptor } from "../../common/idempotency.interceptor.js";
import { ApprovalsService } from "./approvals.service.js";
import { decideActionSchema, respondCounterSchema, type DecideActionInput, type RespondCounterInput } from "./approval.schemas.js";

@Controller("approvals")
@UseGuards(JwtGuard)
export class ApprovalsController {
  constructor(@Inject(ApprovalsService) private readonly approvals: ApprovalsService) {}

  @Get("inbox")
  @RequirePermissions("approval:read_inbox")
  inbox(@Req() req: AuthenticatedRequest) {
    return this.approvals.inbox(req);
  }

  @Get("requests/:id")
  @RequirePermissions("approval:read_inbox")
  getRequest(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.approvals.getRequestDetail(req, id);
  }

  @Post("steps/:stepId/actions")
  @RequirePermissions("approval:decide")
  @UseInterceptors(IdempotencyInterceptor)
  decide(
    @Req() req: AuthenticatedRequest,
    @Param("stepId") stepId: string,
    @Body(new ZodValidationPipe(decideActionSchema)) body: DecideActionInput,
  ) {
    return this.approvals.decide(req, stepId, body);
  }

  @Post("requests/:id/respond-counter")
  @RequirePermissions("approval:decide")
  @UseInterceptors(IdempotencyInterceptor)
  respondCounter(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body(new ZodValidationPipe(respondCounterSchema)) body: RespondCounterInput,
  ) {
    return this.approvals.respondCounter(req, id, body);
  }
}
