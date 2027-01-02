import { Inject, Injectable } from "@nestjs/common";
import { Pool } from "pg";
import { DomainError } from "@eduflow/shared";
import { PG_POOL } from "../../common/pg-pool.token.js";

// membership_roles + role_permissions lookup cached 2min in-memory per membership
@Injectable()
export class PermissionsService {
  private readonly cache = new Map<string, { perms: string[]; expiresAt: number }>();
  private static readonly TTL_MS = 2 * 60 * 1000;

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async getPermissions(tenantId: string, membershipId: string): Promise<string[]> {
    const key = `${tenantId}:${membershipId}`;
    const hit = this.cache.get(key);
    if (hit && hit.expiresAt > Date.now()) return hit.perms;

    // RLS: run under tenant GUC in a transaction
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.current_tenant_id', $1, false)", [tenantId]);
      const { rows } = await client.query<{ permission_key: string }>(
        `SELECT DISTINCT rp.permission_key
           FROM membership_roles mr
           JOIN role_permissions rp ON rp.role_id = mr.role_id
          WHERE mr.tenant_id = $1 AND mr.membership_id = $2`,
        [tenantId, membershipId],
      );
      // Unit head = holder of an active managerial position (e.g. "Тэнхимийн эрхлэгч").
      // Departments have no MANAGER role; the head position itself is what may approve.
      const head = await client.query(
        `SELECT 1 FROM position_assignments pa
           JOIN positions p ON p.id = pa.position_id AND p.tenant_id = pa.tenant_id
          WHERE pa.tenant_id = $1 AND pa.membership_id = $2
            AND pa.effective_to IS NULL AND p.is_managerial = true LIMIT 1`,
        [tenantId, membershipId],
      );
      await client.query("COMMIT");
      const perms = rows.map((r) => r.permission_key);
      if (head.rows.length > 0) {
        for (const p of ["approval:read_inbox", "approval:decide"]) {
          if (!perms.includes(p)) perms.push(p);
        }
      }
      this.cache.set(key, { perms, expiresAt: Date.now() + PermissionsService.TTL_MS });
      return perms;
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }

  async assertPermission(tenantId: string, membershipId: string, permission: string): Promise<string[]> {
    const perms = await this.getPermissions(tenantId, membershipId);
    if (!perms.includes(permission)) {
      throw new DomainError("FORBIDDEN", "Эрх хүрэлцэхгүй.", { permission });
    }
    return perms;
  }

  invalidate(tenantId: string, membershipId: string): void {
    this.cache.delete(`${tenantId}:${membershipId}`);
  }
}
