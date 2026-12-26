import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../platform/db/database.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { CommonModule } from "../../common/common.module.js";
import { ApprovalsController } from "./approvals.controller.js";
import { ApprovalsService } from "./approvals.service.js";
import { PolicyEvaluatorService } from "./policy-evaluator.service.js";
import { WorkloadCalculatorService } from "./workload-calculator.service.js";

@Module({
  imports: [DatabaseModule, IdentityModule, CommonModule],
  controllers: [ApprovalsController],
  providers: [ApprovalsService, PolicyEvaluatorService, WorkloadCalculatorService],
  exports: [ApprovalsService, PolicyEvaluatorService, WorkloadCalculatorService],
})
export class ApprovalsModule {}
