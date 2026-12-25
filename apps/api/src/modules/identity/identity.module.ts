import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../platform/db/database.module.js";
import { PG_POOL } from "../../common/pg-pool.token.js";
import { pool } from "../../platform/db/database.module.js";
import { AuthController } from "./auth.controller.js";
import { AuthService } from "./auth.service.js";
import { JwtGuard } from "./jwt.guard.js";
import { PermissionsService } from "./permissions.service.js";

@Module({
  imports: [DatabaseModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    PermissionsService,
    JwtGuard,
    { provide: PG_POOL, useValue: pool },
  ],
  exports: [PermissionsService, JwtGuard],
})
export class IdentityModule {}
