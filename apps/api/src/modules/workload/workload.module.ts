import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../platform/db/database.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { ApprovalsModule } from "../approvals/approvals.module.js";
import { WorkloadController, CalendarsController } from "./workload.controller.js";
import { WorkloadService } from "./workload.service.js";

@Module({
  imports: [DatabaseModule, IdentityModule, ApprovalsModule],
  controllers: [WorkloadController, CalendarsController],
  providers: [WorkloadService],
  exports: [WorkloadService],
})
export class WorkloadModule {}
