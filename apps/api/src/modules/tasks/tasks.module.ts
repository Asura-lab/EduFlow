import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../platform/db/database.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { ApprovalsModule } from "../approvals/approvals.module.js";
import { TasksController } from "./tasks.controller.js";
import { TasksService } from "./tasks.service.js";

@Module({
  imports: [DatabaseModule, IdentityModule, ApprovalsModule],
  controllers: [TasksController],
  providers: [TasksService],
  exports: [TasksService],
})
export class TasksModule {}
