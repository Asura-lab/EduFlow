import { Inject, Injectable } from "@nestjs/common";
import { DomainError } from "@eduflow/shared";
import { DB_POOL, type DBPool } from "../../platform/db/db-tokens.js";
import { TenantContextService } from "../../platform/db/tenant-context.service.js";
import { type QueryableClient } from "../../platform/db/transaction.js";
import type { CreateUnitInput, MoveUnitInput, CreatePositionInput, AssignPositionInput, ReportingLineInput } from "./org.schemas.js";

// org_unit_types/org_units/positions/reporting_lines/delegation rules. All tenant-scoped via RLS.
@Injectable()
export class OrgService {
  constructor(
    @Inject(DB_POOL) private readonly pool: DBPool,
    @Inject(TenantContextService) private readonly tenantContext: TenantContextService,
  ) {}

  async listUnitTypes(tenantId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) =>
      (await c.query("SELECT id, code, name, default_level, color_hex FROM org_unit_types ORDER BY default_level")).rows,
    );
  }

  async createUnitType(tenantId: string, code: string, name: string, defaultLevel: number) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const { rows } = await c.query(
        "INSERT INTO org_unit_types (id, tenant_id, code, name, default_level) VALUES (gen_random_uuid(), $1, $2, $3, $4) RETURNING *",
        [tenantId, code, name, defaultLevel],
      );
      return rows[0];
    });
  }

  // Whole tree in one query; client builds hierarchy from parent_id.
  async getTree(tenantId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const { rows } = await c.query(
        `SELECT u.id, u.parent_id, u.code, u.name, u.sort_order, u.is_active,
                t.code AS type_code, t.name AS type_name,
                p.title AS head_title, m.display_name AS head_name
           FROM org_units u
           JOIN org_unit_types t ON t.id = u.unit_type_id AND t.tenant_id = u.tenant_id
           LEFT JOIN positions p ON p.id = u.head_position_id AND p.tenant_id = u.tenant_id
           LEFT JOIN position_assignments pa ON pa.position_id = u.head_position_id AND pa.tenant_id = u.tenant_id AND pa.effective_to IS NULL
           LEFT JOIN tenant_memberships m ON m.id = pa.membership_id AND m.tenant_id = u.tenant_id
          WHERE u.is_active = true
          ORDER BY u.sort_order, u.name`,
      );
      return rows;
    });
  }

  async createUnit(tenantId: string, input: CreateUnitInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO org_units (id, tenant_id, unit_type_id, parent_id, code, name, head_position_id, sort_order)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [tenantId, input.unit_type_id, input.parent_id ?? null, input.code ?? null, input.name, input.head_position_id ?? null, input.sort_order],
      );
      const unit = rows[0];
      await this.insertClosureRows(c, tenantId, unit.id, input.parent_id ?? null);
      return unit;
    });
  }

  // Closure table maintenance: self row + all (ancestor, new descendant) pairs.
  private async insertClosureRows(c: QueryableClient, tenantId: string, unitId: string, parentId: string | null) {
    await c.query(
      "INSERT INTO org_unit_closure (tenant_id, ancestor_id, descendant_id, depth) VALUES ($1, $2, $2, 0)",
      [tenantId, unitId],
    );
    if (parentId) {
      await c.query(
        `INSERT INTO org_unit_closure (tenant_id, ancestor_id, descendant_id, depth)
         SELECT $1, ancestor_id, $2, depth + 1
           FROM org_unit_closure WHERE descendant_id = $3`,
        [tenantId, unitId, parentId],
      );
    }
  }

  // Move = validate no cycle, detach closure subtree, reattach under new parent, update parent_id.
  async moveUnit(tenantId: string, unitId: string, input: MoveUnitInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const { rows } = await c.query("SELECT parent_id FROM org_units WHERE id = $1 FOR UPDATE", [unitId]);
      const unit = rows[0];
      if (!unit) throw new DomainError("NOT_FOUND", "Нэгж олдсонгүй.");
      const newParent = input.new_parent_id ?? null;
      if (newParent === unitId) throw new DomainError("ORG_CYCLE_DETECTED", "Өөрөө өөртэйгөө эцэг байж болохгүй.");
      if (newParent) {
        // Cycle: new parent must not be a descendant of the moved unit
        const cycle = await c.query(
          "SELECT 1 FROM org_unit_closure WHERE ancestor_id = $1 AND descendant_id = $2",
          [unitId, newParent],
        );
        if (cycle.rows.length > 0) {
          throw new DomainError("ORG_CYCLE_DETECTED", "Дэд нэгж рүү зөөхөд мөчлөг үүснэ.");
        }
        const parentExists = await c.query("SELECT 1 FROM org_units WHERE id = $1 AND is_active = true", [newParent]);
        if (parentExists.rows.length === 0) throw new DomainError("NOT_FOUND", "Шинэ эцэг нэгж олдсонгүй.");
      }
      // Detach subtree rows that describe ancestors through the OLD parent
      await c.query(
        `DELETE FROM org_unit_closure a
           USING org_unit_closure d
          WHERE a.descendant_id = d.descendant_id
            AND d.ancestor_id = $1
            AND a.ancestor_id <> $1
            AND a.tenant_id = $2`,
        [unitId, tenantId],
      );
      await c.query("UPDATE org_units SET parent_id = $2, version = version + 1, updated_at = now() WHERE id = $1", [unitId, newParent]);
      if (newParent) {
        await c.query(
          `INSERT INTO org_unit_closure (tenant_id, ancestor_id, descendant_id, depth)
           SELECT a.ancestor_id, d.descendant_id, a.depth + d.depth + 1
             FROM org_unit_closure a, org_unit_closure d
            WHERE a.descendant_id = $2 AND d.ancestor_id = $1`,
          [unitId, newParent],
        );
      }
      return { ok: true };
    });
  }

  async archiveUnit(tenantId: string, unitId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const activeChildren = await c.query(
        "SELECT 1 FROM org_units WHERE parent_id = $1 AND is_active = true LIMIT 1",
        [unitId],
      );
      if (activeChildren.rows.length > 0) {
        throw new DomainError("POLICY_BLOCKED", "Идэвхтэй дэд нэгжтэй нэгжийг архивлахгүй.");
      }
      const openTasks = await c.query(
        "SELECT 1 FROM task_targets tt JOIN tasks t ON t.id = tt.task_id AND t.tenant_id = tt.tenant_id WHERE tt.target_org_unit_id = $1 AND t.status IN ('APPROVED','IN_PROGRESS','BLOCKED','IN_REVIEW','CHANGES_REQUESTED') LIMIT 1",
        [unitId],
      );
      if (openTasks.rows.length > 0) {
        throw new DomainError("POLICY_BLOCKED", "Нээлттэй ажилтай нэгжийг архивлахгүй.");
      }
      const { rows } = await c.query(
        "UPDATE org_units SET is_active = false, archived_at = now(), version = version + 1 WHERE id = $1 RETURNING id",
        [unitId],
      );
      if (rows.length === 0) throw new DomainError("NOT_FOUND", "Нэгж олдсонгүй.");
      return { ok: true };
    });
  }

  async createPosition(tenantId: string, input: CreatePositionInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO positions (id, tenant_id, org_unit_id, code, title, rank_level, is_managerial)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6) RETURNING *`,
        [tenantId, input.org_unit_id, input.code ?? null, input.title, input.rank_level, input.is_managerial],
      );
      return rows[0];
    });
  }

  async listPositions(tenantId: string, unitId?: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      if (unitId) {
        return (await c.query(
          "SELECT * FROM positions WHERE org_unit_id = $1 AND is_active = true ORDER BY rank_level",
          [unitId],
        )).rows;
      }
      return (await c.query("SELECT * FROM positions WHERE is_active = true ORDER BY org_unit_id, rank_level")).rows;
    });
  }

  async assignPosition(tenantId: string, input: AssignPositionInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const overlap = await c.query(
        `SELECT 1 FROM position_assignments
          WHERE tenant_id = $1 AND position_id = $2 AND effective_to IS NULL LIMIT 1`,
        [tenantId, input.position_id],
      );
      if (overlap.rows.length > 0) {
        throw new DomainError("INVALID_STATE_TRANSITION", "Албан тушаал өөр хүнтэй хүчинтэй байна.");
      }
      const { rows } = await c.query(
        `INSERT INTO position_assignments (id, tenant_id, membership_id, position_id, is_primary, fte_ratio, effective_from, effective_to)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [tenantId, input.membership_id, input.position_id, input.is_primary, input.fte_ratio, input.effective_from, input.effective_to ?? null],
      );
      return rows[0];
    });
  }

  async listReportingLines(tenantId: string, membershipId?: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      if (membershipId) {
        return (await c.query(
          "SELECT * FROM reporting_lines WHERE subordinate_membership_id = $1 AND effective_to IS NULL",
          [membershipId],
        )).rows;
      }
      return (await c.query("SELECT * FROM reporting_lines WHERE effective_to IS NULL")).rows;
    });
  }

  async createReportingLine(tenantId: string, input: ReportingLineInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      if (!input.manager_membership_id && !input.manager_position_id) {
        throw new DomainError("VALIDATION_ERROR", "Дарга хүн эсвэл албан тушаалаар заавал өгнө.");
      }
      // PRIMARY uniqueness is enforced by the one_primary_manager EXCLUDE constraint (23P01)
      const { rows } = await c.query(
        `INSERT INTO reporting_lines
           (id, tenant_id, subordinate_membership_id, subordinate_position_id, manager_membership_id, manager_position_id, line_type, effective_from, effective_to)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
        [tenantId, input.subordinate_membership_id, input.subordinate_position_id ?? null,
         input.manager_membership_id ?? null, input.manager_position_id ?? null,
         input.line_type, input.effective_from, input.effective_to ?? null],
      );
      return rows[0];
    });
  }

  async deleteReportingLine(tenantId: string, lineId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const { rows } = await c.query(
        "UPDATE reporting_lines SET effective_to = CURRENT_DATE WHERE id = $1 AND effective_to IS NULL RETURNING id",
        [lineId],
      );
      if (rows.length === 0) throw new DomainError("NOT_FOUND", "Харьяалал олдсонгүй эсвэл аль хэдийн дууссан.");
      return { ok: true };
    });
  }

  // ManagerResolver: PRIMARY line -> position holder -> head fallback -> walk up -> MANAGER_MISSING
  async resolveManager(tenantId: string, membershipId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const resolved = await this.resolveManagerInner(c, tenantId, membershipId);
      if (!resolved) {
        throw new DomainError("POLICY_BLOCKED", "Шууд удирдлага олдсонгүй (MANAGER_MISSING).");
      }
      return resolved;
    });
  }

  private async resolveManagerInner(c: QueryableClient, tenantId: string, membershipId: string) {
    // 1. Active PRIMARY line
    const primary = await c.query(
      `SELECT manager_membership_id, manager_position_id FROM reporting_lines
        WHERE subordinate_membership_id = $1 AND line_type = 'PRIMARY' AND effective_to IS NULL LIMIT 1`,
      [membershipId],
    );
    const line = primary.rows[0];
    let managerId: string | null = null;
    if (line?.manager_membership_id) managerId = line.manager_membership_id;
    else if (line?.manager_position_id) managerId = await this.holderOfPosition(c, tenantId, line.manager_position_id);

    // 2. Fallback: unit head of the member's primary unit, walking up
    if (!managerId) {
      const memberUnit = await c.query(
        `SELECT u.id, u.parent_id, u.head_position_id
           FROM position_assignments pa
           JOIN positions p ON p.id = pa.position_id AND p.tenant_id = pa.tenant_id
           JOIN org_units u ON u.id = p.org_unit_id AND u.tenant_id = p.tenant_id
          WHERE pa.membership_id = $1 AND pa.effective_to IS NULL
          ORDER BY pa.is_primary DESC LIMIT 1`,
        [membershipId],
      );
      let cur = memberUnit.rows[0];
      let guard = 0;
      while (cur && guard < 10) {
        if (cur.head_position_id) {
          const head = await this.holderOfPosition(c, tenantId, cur.head_position_id);
          if (head && head !== membershipId) { managerId = head; break; }
        }
        if (!cur.parent_id) break;
        const parent = await c.query(
          "SELECT id, parent_id, head_position_id FROM org_units WHERE id = $1",
          [cur.parent_id],
        );
        cur = parent.rows[0];
        guard++;
      }
    }
    if (!managerId || managerId === membershipId) return null;
    const mgr = await c.query(
      "SELECT tm.id AS membership_id, tm.display_name, u.email::text AS email FROM tenant_memberships tm JOIN users u ON u.id = tm.user_id WHERE tm.id = $1",
      [managerId],
    );
    return mgr.rows[0] ?? null;
  }

  private async holderOfPosition(c: QueryableClient, tenantId: string, positionId: string): Promise<string | null> {
    const { rows } = await c.query(
      "SELECT membership_id FROM position_assignments WHERE position_id = $1 AND tenant_id = $2 AND effective_to IS NULL LIMIT 1",
      [positionId, tenantId],
    );
    return rows[0]?.membership_id ?? null;
  }

  // S10 batch editor: preview applies changes in a transaction and ROLLS BACK, returning affected members.
  // Apply runs the same batch for real under a tenant_settings row lock (org_version optimistic check).
  async previewChanges(tenantId: string, clientVersion: number, changes: unknown[]) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const result = await this.applyBatch(c, tenantId, changes, { dryRun: true });
      await c.query("ROLLBACK"); // discard all writes; runInTenant will also roll back on throw-safe path
      return result;
    });
  }

  async applyChanges(tenantId: string, clientVersion: number, changes: { client_id: string; operation: string; data: unknown }[]) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const lock = await c.query("SELECT org_version FROM tenant_settings WHERE tenant_id = $1 FOR UPDATE", [tenantId]);
      const dbVersion = lock.rows[0]?.org_version;
      if (dbVersion === undefined) throw new DomainError("NOT_FOUND", "Tenant тохиргоо олдсонгүй.");
      if (Number(dbVersion) !== clientVersion) {
        throw new DomainError("VERSION_CONFLICT", "Бүтцийн хувилбар хуучирсан. Дахин ачаална уу.", { current_version: Number(dbVersion) });
      }
      const result = await this.applyBatch(c, tenantId, changes, { dryRun: false });
      await c.query("UPDATE tenant_settings SET org_version = org_version + 1, updated_at = now() WHERE tenant_id = $1", [tenantId]);
      return { ...result, new_version: Number(dbVersion) + 1 };
    });
  }

  private async applyBatch(
    c: QueryableClient,
    tenantId: string,
    changes: unknown[],
    opts: { dryRun: boolean },
  ) {
    const clientIds = new Map<string, string>(); // client_id -> created entity id
    const affectedMembers = new Set<string>();
    const warnings: string[] = [];
    const errors: { row: number; reason: string }[] = [];

    for (let i = 0; i < changes.length; i++) {
      const ch = changes[i] as { client_id?: string; operation?: string; data?: Record<string, unknown> };
      try {
        if (!ch.operation || !ch.data) throw new DomainError("VALIDATION_ERROR", "operation, data заавал.");
        switch (ch.operation) {
          case "create_unit": {
            // Inline create: applyBatch already runs inside a tenant transaction; calling
            // createUnit would open a nested runInTenant (nested BEGIN -> error).
            const { rows } = await c.query(
              `INSERT INTO org_units (id, tenant_id, unit_type_id, parent_id, code, name, head_position_id, sort_order)
               VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7) RETURNING *`,
              [tenantId, ch.data.unit_type_id, ch.data.parent_id ?? null, ch.data.code ?? null, ch.data.name, ch.data.head_position_id ?? null, ch.data.sort_order ?? 0],
            );
            await this.insertClosureRows(c, tenantId, rows[0].id, (ch.data.parent_id as string) ?? null);
            if (ch.client_id) clientIds.set(ch.client_id, rows[0].id);
            break;
          }
          case "move_unit": {
            const unitId = ch.data.unit_id as string;
            const newParent = (ch.data.new_parent_id as string) ?? null;
            if (newParent) {
              const cycle = await c.query("SELECT 1 FROM org_unit_closure WHERE ancestor_id = $1 AND descendant_id = $2", [unitId, newParent]);
              if (cycle.rows.length > 0) throw new DomainError("ORG_CYCLE_DETECTED", "Мөчлөг үүснэ.");
            }
            await c.query(
              `DELETE FROM org_unit_closure a USING org_unit_closure d
                WHERE a.descendant_id = d.descendant_id AND d.ancestor_id = $1 AND a.ancestor_id <> $1 AND a.tenant_id = $2`,
              [unitId, tenantId],
            );
            await c.query("UPDATE org_units SET parent_id = $2, version = version + 1, updated_at = now() WHERE id = $1 AND tenant_id = $2", [unitId, tenantId]);
            if (newParent) {
              await c.query(
                `INSERT INTO org_unit_closure (tenant_id, ancestor_id, descendant_id, depth)
                 SELECT a.ancestor_id, d.descendant_id, a.depth + d.depth + 1
                   FROM org_unit_closure a, org_unit_closure d
                  WHERE a.descendant_id = $2 AND d.ancestor_id = $1`,
                [unitId, newParent],
              );
            }
            break;
          }
          case "archive_unit": {
            const { rows: arch } = await c.query(
              "UPDATE org_units SET is_active = false, archived_at = now(), version = version + 1 WHERE id = $1 AND tenant_id = $2 RETURNING id",
              [ch.data.unit_id, tenantId],
            );
            if (arch.length === 0) throw new DomainError("NOT_FOUND", "Нэгж олдсонгүй.");
            break;
          }
          case "create_position": {
            await c.query(
              `INSERT INTO positions (id, tenant_id, org_unit_id, code, title, rank_level, is_managerial)
               VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)`,
              [tenantId, ch.data.org_unit_id, ch.data.code ?? null, ch.data.title, ch.data.rank_level ?? 10, ch.data.is_managerial ?? false],
            );
            break;
          }
          case "assign_position": {
            await c.query(
              `INSERT INTO position_assignments (id, tenant_id, membership_id, position_id, is_primary, fte_ratio, effective_from, effective_to)
               VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7)`,
              [tenantId, ch.data.membership_id, ch.data.position_id, ch.data.is_primary ?? true, ch.data.fte_ratio ?? 1, ch.data.effective_from, ch.data.effective_to ?? null],
            );
            affectedMembers.add(ch.data.membership_id as string);
            break;
          }
          case "set_reporting_line": {
            await c.query(
              `INSERT INTO reporting_lines
                 (id, tenant_id, subordinate_membership_id, subordinate_position_id, manager_membership_id, manager_position_id, line_type, effective_from, effective_to)
               VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8)`,
              [tenantId, ch.data.subordinate_membership_id, ch.data.subordinate_position_id ?? null,
               ch.data.manager_membership_id ?? null, ch.data.manager_position_id ?? null,
               ch.data.line_type ?? "PRIMARY", ch.data.effective_from, ch.data.effective_to ?? null],
            );
            affectedMembers.add(ch.data.subordinate_membership_id as string);
            break;
          }
          case "end_reporting_line": {
            await c.query(
              "UPDATE reporting_lines SET effective_to = CURRENT_DATE WHERE id = $1 AND tenant_id = $2 AND effective_to IS NULL",
              [ch.data.line_id, tenantId],
            );
            break;
          }
          default:
            throw new DomainError("VALIDATION_ERROR", `Үйлдэл танигдсангүй: ${ch.operation}`);
        }
      } catch (err) {
        const msg = err instanceof DomainError ? err.message : "Дотоод алдаа";
        errors.push({ row: i + 1, reason: msg });
        if (opts.dryRun) {
          // dry run: undo this change's writes by rolling the whole thing at the end
          continue;
        }
        throw err; // apply is all-or-nothing
      }
    }
    if (errors.length > 0 && opts.dryRun) {
      // report all problems without committing anything
    }
    return {
      client_id_map: Object.fromEntries(clientIds),
      affected_members: [...affectedMembers].filter(Boolean),
      warnings,
      errors,
    };
  }
}
