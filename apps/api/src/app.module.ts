import { Module } from "@nestjs/common";
import { IdentityModule } from "./modules/identity/identity.module.js";
import { OrgModule } from "./modules/org/org.module.js";
import { TasksModule } from "./modules/tasks/tasks.module.js";
import { WorkloadModule } from "./modules/workload/workload.module.js";
import { AdminModule } from "./modules/admin/admin.module.js";
import { ApprovalsModule } from "./modules/approvals/approvals.module.js";
import { HealthController } from "./health.controller.js";

@Module({
  imports: [IdentityModule, OrgModule, AdminModule, TasksModule, WorkloadModule, ApprovalsModule],
  controllers: [HealthController],
})
export class AppModule {}
