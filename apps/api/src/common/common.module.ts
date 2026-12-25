import { Global, Module } from "@nestjs/common";
import { pino } from "pino";
import { DomainErrorFilter } from "./domain-error.filter.js";
import { PINO_LOGGER } from "./logger.token.js";
import { TenantContextService } from "./tenant-context.service.js";
import { IdempotencyInterceptor } from "./idempotency.interceptor.js";
import { ZodValidationPipe } from "./validation.pipe.js";
import { Pool } from "pg";
import { PG_POOL } from "./pg-pool.token.js";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL ?? "postgresql://eduflow:eduflow_dev@localhost:5434/eduflow",
});

@Global()
@Module({
  providers: [
    TenantContextService,
    { provide: PINO_LOGGER, useValue: pino({ level: process.env.LOG_LEVEL ?? "info" }) },
    { provide: PG_POOL, useValue: pool },
    IdempotencyInterceptor,
  ],
  exports: [TenantContextService, PINO_LOGGER, PG_POOL, IdempotencyInterceptor],
})
export class CommonModule {}
