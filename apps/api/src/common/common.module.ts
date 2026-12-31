import { Global, Module } from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { pino } from "pino";
import { DomainErrorFilter } from "./domain-error.filter.js";
import { AuditService } from "./audit.service.js";
import { AuditContextInterceptor } from "./audit-context.interceptor.js";
import { PINO_LOGGER } from "./logger.token.js";
import { TenantContextService } from "./tenant-context.service.js";
import { IdempotencyInterceptor } from "./idempotency.interceptor.js";
import { ZodValidationPipe } from "./validation.pipe.js";
import { Mailer } from "./mailer.service.js";
import { Pool } from "pg";
import { PG_POOL } from "./pg-pool.token.js";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL ?? "postgresql://eduflow:eduflow_dev@localhost:5434/eduflow",
});

@Global()
@Module({
  providers: [
    TenantContextService,
    AuditService,
    { provide: APP_INTERCEPTOR, useClass: AuditContextInterceptor },
    { provide: PINO_LOGGER, useValue: pino({ level: process.env.LOG_LEVEL ?? "info" }) },
    { provide: PG_POOL, useValue: pool },
    IdempotencyInterceptor,
    Mailer,
  ],
  exports: [TenantContextService, AuditService, PINO_LOGGER, PG_POOL, IdempotencyInterceptor, Mailer],
})
export class CommonModule {}
