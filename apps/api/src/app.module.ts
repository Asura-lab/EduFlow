import { Module } from "@nestjs/common";
import { IdentityModule } from "./modules/identity/identity.module.js";
import { OrgModule } from "./modules/org/org.module.js";
import { ApprovalsModule } from "./modules/approvals/approvals.module.js";
import { HealthController } from "./health.controller.js";

@Module({
  imports: [IdentityModule, OrgModule, ApprovalsModule],
  controllers: [HealthController],
})
export class AppModule {}
