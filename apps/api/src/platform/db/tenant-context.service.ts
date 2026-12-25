import { Inject, Injectable } from "@nestjs/common";
import { PoolClient } from "pg";
import { DB_POOL, type DBPool } from "./db-tokens.js";
import { type QueryableClient } from "./transaction.js";

// Sole gateway for tenant-scoped queries: guarantees RLS sees app.current_tenant_id.
@Injectable()
export class TenantContextService {
  constructor(@Inject(DB_POOL) private readonly pool: DBPool) {}

  async runInTenant<T>(
    tenantId: string,
    fn: (client: QueryableClient) => Promise<T>,
  ): Promise<T> {
    const client: PoolClient = await this.pool.connect();
    try {
      await client.query("BEGIN");
      // Parameterized set_config: tenant id never concatenated into SQL.
      await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [
        tenantId,
      ]);
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }
}
