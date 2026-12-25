import {
  CallHandler,
  ExecutionContext,
  Inject,
  Injectable,
  NestInterceptor,
} from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { DomainError } from "@eduflow/shared";
import { createHash } from "node:crypto";
import { Observable, tap } from "rxjs";
import { Pool } from "pg";
import { PG_POOL } from "./pg-pool.token.js";
import { TenantContextService } from "./tenant-context.service.js";

const IDEMPOTENCY_TTL_DAYS = 24;

interface StoredResponse {
  status: number;
  body: unknown;
}

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly tenantContext: TenantContextService,
    private readonly adapterHost: HttpAdapterHost,
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (context.getType() !== "http") return next.handle();
    const request = context.switchToHttp().getRequest();
    if (request.method === "GET") return next.handle();

    const key = request.headers["idempotency-key"];
    if (typeof key !== "string" || key.length === 0 || key.length > 128) {
      return next.handle();
    }

    const { tenantId, membershipId } = this.tenantContext.require();
    const requestHash = createHash("sha256")
      .update(JSON.stringify({ url: request.url, body: request.body }))
      .digest("hex");

    // Replay check runs in its own transaction: the handler may hold/commit its own.
    const existing = await this.lookup(tenantId, membershipId, key);
    if (existing) {
      if (existing.request_hash !== requestHash) {
        throw new DomainError(
          "VERSION_CONFLICT",
          "Idempotency-Key was already used with a different request payload",
          { key },
        );
      }
      const stored = existing.response_body as StoredResponse;
      const response = context.switchToHttp().getResponse();
      this.adapterHost.httpAdapter.reply(response, stored.body, stored.status);
      return new Observable<never>(() => {
        // Response already replayed; subscribe must not re-run the handler.
        return () => {};
      });
    }

    return next.handle().pipe(
      tap((data) => {
        const response = context.switchToHttp().getResponse();
        void this.store(tenantId, membershipId, key, requestHash, response.statusCode, data).catch(
          (err) => {
            // Storing is best-effort: a failed store only loses replay protection.
            console.error({ err, key }, "Failed to store idempotency response");
          },
        );
      }),
    );
  }

  private async lookup(
    tenantId: string,
    membershipId: string,
    key: string,
  ): Promise<{ request_hash: string; response_body: unknown } | null> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      // SET LOCAL cannot take bind params; set_config(..., true) scopes the GUC to this transaction.
      await client.query("SELECT set_config($1, $2, true)", ["app.current_tenant_id", tenantId]);
      const result = await client.query(
        `SELECT request_hash, response_body FROM idempotency_keys
         WHERE tenant_id = $1 AND membership_id = $2 AND key = $3 AND expires_at > now()`,
        [tenantId, membershipId, key],
      );
      await client.query("COMMIT");
      return result.rows[0] ?? null;
    } finally {
      await client.query("ROLLBACK").catch(() => {});
      client.release();
    }
  }

  private async store(
    tenantId: string,
    membershipId: string,
    key: string,
    requestHash: string,
    statusCode: number,
    body: unknown,
  ): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      // SET LOCAL cannot take bind params; set_config(..., true) scopes the GUC to this transaction.
      await client.query("SELECT set_config($1, $2, true)", ["app.current_tenant_id", tenantId]);
      await client.query(
        `INSERT INTO idempotency_keys
           (tenant_id, membership_id, key, request_hash, response_code, response_body, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $7))
         ON CONFLICT (tenant_id, membership_id, key) DO NOTHING`,
        [
          tenantId,
          membershipId,
          key,
          requestHash,
          statusCode,
          JSON.stringify({ status: statusCode, body } satisfies StoredResponse),
          IDEMPOTENCY_TTL_DAYS,
        ],
      );
      await client.query("COMMIT");
    } finally {
      await client.query("ROLLBACK").catch(() => {});
      client.release();
    }
  }
}
