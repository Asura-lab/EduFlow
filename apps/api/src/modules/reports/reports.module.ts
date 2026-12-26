import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../platform/db/database.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { ReportsController } from "./reports.controller.js";
import { ReportsService } from "./reports.service.js";

@Module({
  imports: [DatabaseModule, IdentityModule],
  controllers: [ReportsController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
