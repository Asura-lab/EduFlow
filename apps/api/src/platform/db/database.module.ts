import { Global, Module } from "@nestjs/common";
import { Pool } from "pg";
import { TenantContextService } from "./tenant-context.service.js";
import { DB_POOL } from "./db-tokens.js";

// Pool is app-wide singleton; connectionString comes from env, never code.
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,
});

pool.on("error", (err) => {
  // Idle-client backend errors (network, crash) must not take down the process silently.
  console.error("Unexpected idle pool client error", err);
});

@Global()
@Module({
  providers: [
    { provide: DB_POOL, useValue: pool },
    TenantContextService,
  ],
  exports: [DB_POOL, TenantContextService],
})
export class DatabaseModule {}

export { DB_POOL } from "./db-tokens.js";
export { TenantContextService } from "./tenant-context.service.js";
export { withTransaction } from "./transaction.js";
export type { QueryableClient } from "./transaction.js";
