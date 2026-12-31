import { Inject, Injectable } from "@nestjs/common";
import { DomainError } from "@eduflow/shared";
import { DB_POOL, type DBPool } from "../../platform/db/db-tokens.js";
import { TenantContextService } from "../../platform/db/tenant-context.service.js";
import { type QueryableClient } from "../../platform/db/transaction.js";
import { AuditService } from "../../common/audit.service.js";
import type { CreateUnitInput, MoveUnitInput, CreatePositionInput, AssignPositionInput, ReportingLineInput, CreateGroupInput, UpdateGroupInput, CreateGroupLinkInput, UpdateGroupLinkInput } from "./org.schemas.js";

// org_unit_types/org_units/positions/reporting_lines/delegation rules. All tenant-scoped via RLS.
@Injectable()
export class OrgService {
  constructor(
    @Inject(DB_POOL) private readonly pool: DBPool,
    @Inject(TenantContextService) private readonly tenantContext: TenantContextService,
    @Inject(AuditService) private readonly audit: AuditService,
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

  // Unit detail: members via active position assignments (org chart drawer).
  async listUnitMembers(tenantId: string, unitId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const { rows } = await c.query(
        `SELECT tm.id AS membership_id, tm.display_name, u.email::text AS email,
                p.title AS position_title, p.is_managerial, pa.is_primary, pa.fte_ratio
           FROM position_assignments pa
           JOIN positions p ON p.id = pa.position_id AND p.tenant_id = pa.tenant_id
           JOIN tenant_memberships tm ON tm.id = pa.membership_id AND tm.tenant_id = pa.tenant_id
           JOIN users u ON u.id = tm.user_id
          WHERE p.tenant_id = $2 AND p.org_unit_id = $1 AND p.is_active = true AND pa.effective_to IS NULL
          ORDER BY p.is_managerial DESC, p.rank_level, tm.display_name`,
        [unitId, tenantId],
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

  // --- Working groups (api-spec: /working-groups) + group links (/org/group-links) ---

  async listGroups(tenantId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) =>
      (await c.query(
        `SELECT g.id, g.name, g.body_category::text AS body_category, g.lifespan_type::text AS lifespan_type,
                g.is_independent, g.privacy_level::text AS privacy_level, g.parent_org_unit_id,
                g.charter_ref_no, g.purpose, g.chair_id, g.secretary_id, g.start_date, g.end_date,
                g.archived_at, g.status,
                chair.display_name AS chair_name, sec.display_name AS secretary_name,
                (SELECT count(*)::int FROM working_group_members gm
                  WHERE gm.tenant_id = g.tenant_id AND gm.working_group_id = g.id
                    AND gm.effective_to IS NULL) AS member_count
           FROM working_groups g
           JOIN tenant_memberships chair ON chair.tenant_id = g.tenant_id AND chair.id = g.chair_id
           LEFT JOIN tenant_memberships sec ON sec.tenant_id = g.tenant_id AND sec.id = g.secretary_id
          WHERE g.archived_at IS NULL
          ORDER BY g.start_date DESC, g.name`,
      )).rows,
    );
  }

  async createGroup(tenantId: string, input: CreateGroupInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      // SR-15: independent body = no parent, permanent, restricted
      if (input.is_independent && (input.parent_org_unit_id || input.lifespan_type !== "PERMANENT" || input.privacy_level !== "RESTRICTED_MEMBERS")) {
        throw new DomainError("VALIDATION_ERROR", "Тусгаар байгууллага: эцэг нэгжгүй, байнгы, хаалттай нууцлалтай байна.");
      }
      if (input.lifespan_type === "TEMPORARY" && !input.end_date) {
        throw new DomainError("VALIDATION_ERROR", "Түр бүлэгт дуусах огноо заавал.");
      }
      if (input.end_date && input.end_date < input.start_date) {
        throw new DomainError("VALIDATION_ERROR", "Дуусах огноо эхлэхээс өмнө байж болохгүй.");
      }
      const chairActive = await c.query(
        "SELECT 1 FROM tenant_memberships WHERE tenant_id = $1 AND id = $2 AND status = 'ACTIVE'",
        [tenantId, input.chair_id],
      );
      if (chairActive.rows.length === 0) throw new DomainError("NOT_FOUND", "Ахлагчийн гишүүнчлэл олдсонгүй.");
      const { rows } = await c.query(
        `INSERT INTO working_groups
           (id, tenant_id, name, body_category, lifespan_type, is_independent, privacy_level,
            parent_org_unit_id, charter_ref_no, purpose, chair_id, secretary_id, start_date, end_date)
         VALUES (gen_random_uuid(), $1, $2, $3::group_category, $4::group_lifespan, $5, $6::group_privacy_level,
                 $7, $8, $9, $10, $11, $12, $13) RETURNING *`,
        [tenantId, input.name, input.body_category, input.lifespan_type, input.is_independent,
         input.privacy_level, input.parent_org_unit_id ?? null, input.charter_ref_no ?? null,
         input.purpose ?? null, input.chair_id, input.secretary_id ?? null, input.start_date, input.end_date ?? null],
      );
      return rows[0];
    });
  }

  async updateGroup(tenantId: string, groupId: string, input: UpdateGroupInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      if (input.archived === true) {
        const openTargets = await c.query(
          `SELECT 1 FROM task_targets tt JOIN tasks t ON t.id = tt.task_id AND t.tenant_id = tt.tenant_id
            WHERE tt.target_working_group_id = $1 AND t.status IN ('APPROVED','IN_PROGRESS','BLOCKED','IN_REVIEW','CHANGES_REQUESTED') LIMIT 1`,
          [groupId],
        );
        if (openTargets.rows.length > 0) {
          throw new DomainError("POLICY_BLOCKED", "Нээлттэй ажилтай бүлгийг архивлахгүй.");
        }
      }
      const { rows } = await c.query(
        `UPDATE working_groups SET
            name = COALESCE($3, name),
            purpose = COALESCE($4, purpose),
            secretary_id = COALESCE($5, secretary_id),
            end_date = COALESCE($6, end_date),
            archived_at = CASE WHEN $7 THEN now() ELSE archived_at END,
            status = CASE WHEN $7 THEN 'ARCHIVED' ELSE status END
          WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL RETURNING *`,
        [tenantId, groupId, input.name ?? null, input.purpose ?? null, input.secretary_id ?? null,
         input.end_date ?? null, input.archived === true],
      );
      if (rows.length === 0) throw new DomainError("NOT_FOUND", "Бүлэг олдсонгүй эсвэл аль хэдийн архивлагдсан.");
      return rows[0];
    });
  }

  async listGroupLinks(tenantId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) =>
      (await c.query(
        `SELECT gl.id, gl.group_a, gl.group_b, gl.valid_from, gl.valid_to,
                ga.name AS group_a_name, gb.name AS group_b_name
           FROM group_links gl
           JOIN working_groups ga ON ga.tenant_id = gl.tenant_id AND ga.id = gl.group_a
           JOIN working_groups gb ON gb.tenant_id = gl.tenant_id AND gb.id = gl.group_b
          WHERE gl.valid_to IS NULL OR gl.valid_to >= CURRENT_DATE
          ORDER BY gl.valid_from DESC`,
      )).rows,
    );
  }

  async createGroupLink(tenantId: string, input: CreateGroupLinkInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      if (input.group_a === input.group_b) {
        throw new DomainError("VALIDATION_ERROR", "Өөрөө өөртэйгөө холбогдохгүй.");
      }
      // canonical order satisfies the group_a < group_b CHECK
      const [a, b] = [input.group_a, input.group_b].sort();
      if (input.valid_to && input.valid_to <= input.valid_from) {
        throw new DomainError("VALIDATION_ERROR", "Дуусах огноо эхлэхээс хойш байна.");
      }
      const { rows } = await c.query(
        `INSERT INTO group_links (id, tenant_id, group_a, group_b, valid_from, valid_to)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5) RETURNING *`,
        [tenantId, a, b, input.valid_from, input.valid_to ?? null],
      );
      return rows[0];
    });
  }

  async updateGroupLink(tenantId: string, linkId: string, input: UpdateGroupLinkInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const existing = await c.query(
        "SELECT valid_from::text AS valid_from FROM group_links WHERE tenant_id = $1 AND id = $2 AND valid_to IS NULL",
        [tenantId, linkId],
      );
      if (existing.rows.length === 0) throw new DomainError("NOT_FOUND", "Холбоо олдсонгүй эсвэл аль хэдийн дууссан.");
      const validFrom = String(existing.rows[0].valid_from).slice(0, 10);
      if (input.valid_to && input.valid_to <= validFrom) {
        throw new DomainError("VALIDATION_ERROR", "Дуусах огноо эхлэхээс хойш байна.");
      }
      const { rows } = await c.query(
        "UPDATE group_links SET valid_to = $3 WHERE tenant_id = $1 AND id = $2 AND valid_to IS NULL RETURNING *",
        [tenantId, linkId, input.valid_to ?? null],
      );
      if (rows.length === 0) throw new DomainError("NOT_FOUND", "Холбоо олдсонгүй эсвэл аль хэдийн дууссан.");
      return rows[0];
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
      // One audit row per applied batch: entity is the settings row that owns org_version.
      await this.audit.recordFromContext(c, {
        tenantId,
        action: "org.changes_applied",
        entityType: "tenant_settings",
        entityId: tenantId,
        before: { org_version: Number(dbVersion) },
        after: {
          org_version: Number(dbVersion) + 1,
          changes: changes.map((ch) => ch.operation),
          affected_members: result.affected_members.length,
        },
      });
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
