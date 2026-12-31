import { Inject, Injectable } from "@nestjs/common";
import type { QueryableClient } from "../platform/db/transaction.js";
import { TenantContextService } from "./tenant-context.service.js";

// Append-only audit writer (SR-07, system-architecture §6 step 4): business
// writes and their audit row land in the same transaction, so the log can
// never claim an action that did not commit. audit_logs is partitioned by
// created_at, so DB default now() routes to the right partition.

export interface AuditEntry {
  tenantId: string;
  actorId: string | null; // membership id, or null for system
  actorRole: string | null; // primary role code from the JWT payload
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  ip?: string | null;
  requestId?: string | null;
}

const ROLE_PRIORITY = ["TENANT_OWNER", "TENANT_ADMIN", "EXECUTIVE", "MANAGER", "EMPLOYEE", "OBSERVER"];

export function primaryRole(roles: string[] | undefined): string | null {
  if (!roles || roles.length === 0) return null;
  for (const r of ROLE_PRIORITY) {
    if (roles.includes(r)) return r;
  }
  return roles[0] ?? null;
}

// audit_logs.request_id is UUID: only persist well-formed ids.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// audit_logs.ip_address is INET: persist only parseable addresses.
function safeInet(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const v = ip.trim().replace(/^::ffff:/, "");
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v)) return v;
  if (/^[0-9a-fA-F:]+$/.test(v) && v.includes(":")) return v;
  return null;
}

function safeUuid(v: string | null | undefined): string | null {
  return v && UUID_RE.test(v) ? v : null;
}

@Injectable()
export class AuditService {
  constructor(@Inject(TenantContextService) private readonly tenantContext: TenantContextService) {}

  // Same-transaction write with actor/role/ip/requestId filled from the request ALS.
  async recordFromContext(
    client: QueryableClient,
    e: Pick<AuditEntry, "tenantId" | "action" | "entityType" | "entityId"> &
      Partial<Pick<AuditEntry, "before" | "after" | "reason" | "actorId">>,
  ): Promise<void> {
    const ctx = this.tenantContext.context;
    await this.record(client, {
      ...e,
      actorId: e.actorId ?? ctx?.membershipId ?? null,
      actorRole: ctx?.actorRole ?? null,
      ip: ctx?.ip ?? null,
      requestId: ctx?.requestId ?? null,
    });
  }

  async record(client: QueryableClient, e: AuditEntry): Promise<void> {
    await client.query(
      `INSERT INTO audit_logs
         (id, tenant_id, actor_id, actor_role, action, entity_type, entity_id,
          before_json, after_json, reason, ip_address, request_id)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10::inet, $11)`,
      [
        e.tenantId,
        e.actorId,
        e.actorRole,
        e.action,
        e.entityType,
        e.entityId,
        e.before !== undefined ? JSON.stringify(e.before) : null,
        e.after !== undefined ? JSON.stringify(e.after) : null,
        e.reason ?? null,
        safeInet(e.ip),
        safeUuid(e.requestId),
      ],
    );
  }
}
