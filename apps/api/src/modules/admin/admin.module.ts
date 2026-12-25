import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../platform/db/database.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { AdminController } from "./admin.controller.js";
import { AdminService } from "./admin.service.js";

@Module({
  imports: [DatabaseModule, IdentityModule],
  controllers: [AdminController],
  providers: [AdminService],
  exports: [AdminService],
})
export class AdminModule {}
