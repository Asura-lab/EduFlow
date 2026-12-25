import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../platform/db/database.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { OrgController } from "./org.controller.js";
import { OrgService } from "./org.service.js";

@Module({
  imports: [DatabaseModule, IdentityModule],
  controllers: [OrgController],
  providers: [OrgService],
  exports: [OrgService],
})
export class OrgModule {}
