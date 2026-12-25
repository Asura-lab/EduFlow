import { Inject, Injectable } from "@nestjs/common";
import { DomainError } from "@eduflow/shared";
import { DB_POOL, type DBPool } from "../../platform/db/db-tokens.js";
import { type QueryableClient } from "../../platform/db/transaction.js";

export interface PolicyEffect {
  effect: "AUTO_APPROVE" | "AUTO_APPROVE_WITH_NOTIFY" | "REQUIRE_APPROVAL";
  approver?: string;
  [key: string]: unknown;
}

export interface PolicyRuleRow {
  id: string;
  rule_code: string;
  priority: number;
  conditions_json: Record<string, unknown>;
  effect_json: PolicyEffect;
}

export interface RequestContext {
  assignmentKind: "DIRECTIVE" | "REQUEST";
  requesterUnitId: string | null;
  assigneeUnitId: string | null;
  unitRelation: "SAME_UNIT" | "DOWNWARD_SUBORDINATE_UNIT" | "UPWARD_PARENT_UNIT" | "CROSS_UNIT";
  projectedPct: number | null;
}

// 5min cache of the active published policy version rules (system-architecture §7)
const POLICY_CACHE_TTL_MS = 5 * 60 * 1000;

interface CacheEntry {
  versionId: string;
  rules: PolicyRuleRow[];
  fallback: PolicyEffect;
  expiresAt: number;
}

@Injectable()
export class PolicyEvaluatorService {
  private cache: CacheEntry | null = null;

  constructor(@Inject(DB_POOL) private readonly pool: DBPool) {}

  // First-match policy table: rules by priority ASC, first condition that holds wins.
  async evaluate(
    tenantId: string,
    ctx: RequestContext,
  ): Promise<{ rule: PolicyRuleRow | null; effect: PolicyEffect; versionId: string }> {
    const entry = await this.loadActiveVersion(tenantId);
    for (const rule of entry.rules) {
      if (this.matches(rule.conditions_json, ctx)) {
        return { rule, effect: rule.effect_json, versionId: entry.versionId };
      }
    }
    return { rule: null, effect: entry.fallback, versionId: entry.versionId };
  }

  invalidate(): void {
    this.cache = null;
  }

  private async loadActiveVersion(tenantId: string): Promise<CacheEntry> {
    if (this.cache && this.cache.expiresAt > Date.now()) return this.cache;
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config($1, $2, true)", ["app.current_tenant_id", tenantId]);
      const versionRes = await client.query<{ id: string; default_fallback_effect: PolicyEffect }>(
        `SELECT v.id, v.default_fallback_effect
           FROM approval_policies p
           JOIN approval_policy_versions v ON v.id = p.active_version_id
          WHERE p.tenant_id = $1 AND v.status = 'PUBLISHED'
          ORDER BY v.version_no DESC
          LIMIT 1`,
        [tenantId],
      );
      const version = versionRes.rows[0];
      if (!version) {
        throw new DomainError("POLICY_BLOCKED", "Идэвхтэй батлах журамын хувилбар олдсонгүй.");
      }
      const rulesRes = await client.query<{
        id: string;
        rule_code: string;
        priority: number;
        conditions_json: Record<string, unknown>;
        effect_json: PolicyEffect;
      }>(
        `SELECT id, rule_code, priority, conditions_json, effect_json
           FROM approval_policy_rules
          WHERE tenant_id = $1 AND policy_version_id = $2 AND is_active = true
          ORDER BY priority ASC`,
        [tenantId, version.id],
      );
      await client.query("COMMIT");
      const entry: CacheEntry = {
        versionId: version.id,
        rules: rulesRes.rows,
        fallback: version.default_fallback_effect,
        expiresAt: Date.now() + POLICY_CACHE_TTL_MS,
      };
      this.cache = entry;
      return entry;
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }

  // Conditions use an allow-listed operator set only (SR-10: no eval/regex).
  private matches(conditions: Record<string, unknown>, ctx: RequestContext): boolean {
    if (!conditions || typeof conditions !== "object") return false;
    for (const [key, expected] of Object.entries(conditions)) {
      if (!this.conditionHolds(key, expected, ctx)) return false;
    }
    return true;
  }

  private conditionHolds(key: string, expected: unknown, ctx: RequestContext): boolean {
    switch (key) {
      case "assignment_kind":
        return ctx.assignmentKind === expected;
      case "unit_relation":
        return ctx.unitRelation === expected;
      case "workload.projected_pct_gte":
        return ctx.projectedPct !== null && ctx.projectedPct >= Number(expected);
      case "workload.projected_pct_lt":
        return ctx.projectedPct !== null && ctx.projectedPct < Number(expected);
      default:
        // Unknown condition keys never match: fail-closed per SR-10 allow-list.
        return false;
    }
  }
}
