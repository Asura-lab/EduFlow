import { Inject, Injectable } from "@nestjs/common";
import { randomBytes, createHash } from "node:crypto";
import { hash as argonHash, Algorithm } from "@node-rs/argon2";
import { DomainError } from "@eduflow/shared";
import { DB_POOL, type DBPool } from "../../platform/db/db-tokens.js";
import { TenantContextService } from "../../platform/db/tenant-context.service.js";
import { PermissionsService } from "../identity/permissions.service.js";
import { Mailer } from "../../common/mailer.service.js";
import { AuditService } from "../../common/audit.service.js";
import type { InviteUserInput, UpdateUserInput } from "./admin.schemas.js";

// Argon2id parameters (same as auth.service.ts)
const ARGON2_OPTS = { algorithm: Algorithm.Argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

// Admin user management (S09): invite, roles, deactivate. Rules: last active admin
// cannot be deactivated; inviting again cancels the previous pending invite.
@Injectable()
export class AdminService {
  constructor(
    @Inject(DB_POOL) private readonly pool: DBPool,
    @Inject(TenantContextService) private readonly tenantContext: TenantContextService,
    @Inject(PermissionsService) private readonly permissions: PermissionsService,
    @Inject(Mailer) private readonly mailer: Mailer,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async listUsers(tenantId: string, q?: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const pattern = q ? `%${q}%` : null;
      const { rows } = await c.query(
        `SELECT tm.id, tm.display_name, tm.status::text AS status, tm.employee_code,
                u.email::text AS email, u.last_login_at,
                COALESCE(array_agg(r.code) FILTER (WHERE r.code IS NOT NULL), '{}') AS roles
           FROM tenant_memberships tm
           JOIN users u ON u.id = tm.user_id
           LEFT JOIN membership_roles mr ON mr.membership_id = tm.id AND mr.tenant_id = tm.tenant_id
           LEFT JOIN roles r ON r.id = mr.role_id
          WHERE ($1::text IS NULL OR u.email ILIKE $1 OR tm.display_name ILIKE $1)
          GROUP BY tm.id, u.email, u.last_login_at
          ORDER BY tm.display_name`,
        [pattern],
      );
      return rows;
    });
  }

  async inviteUser(tenantId: string, input: InviteUserInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      // Email already an active member?
      const existing = await c.query(
        `SELECT tm.id, tm.status::text AS status
           FROM tenant_memberships tm JOIN users u ON u.id = tm.user_id
          WHERE u.email = $1`,
        [input.email],
      );
      if (existing.rows[0]?.status === "ACTIVE") {
        throw new DomainError("INVALID_STATE_TRANSITION", "Энэ имэйлтэй идэвхтэй гишүүн бүртгэлтэй.");
      }
      // Roles must exist in this tenant
      for (const code of input.role_codes) {
        const r = await c.query("SELECT 1 FROM roles WHERE code = $1 AND tenant_id = $2", [code, tenantId]);
        if (r.rows.length === 0) throw new DomainError("VALIDATION_ERROR", `Дүр олдсонгүй: ${code}`);
      }

      let membershipId: string;
      let userId: string;
      if (existing.rows[0]) {
        // Re-invite: cancel old invites, reuse membership
        membershipId = existing.rows[0].id;
        userId = (await c.query("SELECT user_id FROM tenant_memberships WHERE id = $1", [membershipId])).rows[0].user_id;
        await c.query("UPDATE membership_invites SET revoked_at = now() WHERE membership_id = $1 AND revoked_at IS NULL AND used_at IS NULL", [membershipId]);
      } else {
        userId = (await c.query(
          "INSERT INTO users (id, email, full_name) VALUES (gen_random_uuid(), $1, $2) RETURNING id",
          [input.email, input.full_name],
        )).rows[0].id;
        membershipId = (await c.query(
          "INSERT INTO tenant_memberships (id, tenant_id, user_id, display_name, status, invited_at) VALUES (gen_random_uuid(), $1, $2, $3, 'INVITED', now()) RETURNING id",
          [tenantId, userId, input.full_name],
        )).rows[0].id;
      }

      for (const code of input.role_codes) {
        const roleId = (await c.query("SELECT id FROM roles WHERE code = $1 AND tenant_id = $2", [code, tenantId])).rows[0].id;
        await c.query(
          "INSERT INTO membership_roles (tenant_id, membership_id, role_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
          [tenantId, membershipId, roleId],
        );
      }

      const token = randomBytes(32).toString("hex");
      const tokenHash = createHash("sha256").update(token).digest("hex");
      const inviteRow = await c.query(
        "INSERT INTO membership_invites (id, tenant_id, membership_id, token_hash, expires_at) VALUES (gen_random_uuid(), $1, $2, $3, now() + interval '7 days') RETURNING id",
        [tenantId, membershipId, tokenHash],
      );
      await this.audit.recordFromContext(c, {
        tenantId,
        action: "admin.user.invited",
        entityType: "tenant_membership",
        entityId: membershipId,
        after: { email: input.email, role_codes: input.role_codes, invite_id: inviteRow.rows[0]?.id },
      });

      // Random initial password: emailed to the user, must be changed on first login.
      const tempPassword = randomBytes(9).toString("base64url"); // 12 chars, URL-safe
      const passwordHash = await argonHash(tempPassword, ARGON2_OPTS);
      await c.query("UPDATE users SET password_hash = $1, must_change_password = true, updated_at = now() WHERE id = $2", [
        passwordHash,
        userId,
      ]);

      const baseUrl = process.env.WEB_URL ?? "http://localhost:5000";
      const inviteUrl = `${baseUrl}/invite?token=${token}`;
      await this.mailer.send({
        to: input.email,
        subject: "EduFlow системд уригдлаа",
        text: `Сайн байна уу, ${input.full_name}!\n\nТа EduFlow системд уригдлаа.\n\nНэвтрэх имэйл: ${input.email}\nТүр нууц үг: ${tempPassword}\n\nУрилга идэвхжүүлэх: ${inviteUrl}\n\nДээрх холбоосоор орж, түр нууц үгээ баталгаажуулаад өөрийн нууц үгээ үүсгэнэ үү. Урилга 7 хоног хүчинтэй.\n\nХүндэтгэсэн,\nEduFlow систем`,
        html: `<p>Сайн байна уу, ${input.full_name}!</p><p>Та EduFlow системд уригдлаа.</p><p>Нэвтрэх имэйл: <strong>${input.email}</strong><br>Түр нууц үг: <strong>${tempPassword}</strong></p><p><a href="${inviteUrl}">Урилга идэвхжүүлэх</a></p><p>Дээрх холбоосоор орж, түр нууц үгээ баталгаажуулаад өөрийн нууц үгээ үүсгэнэ үү. Урилга 7 хоног хүчинтэй.</p><p>Хүндэтгэсэн,<br>EduFlow систем</p>`,
      });

      return { membership_id: membershipId, invite_token: token };
    });
  }

  async updateUser(tenantId: string, membershipId: string, input: UpdateUserInput) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const cur = await c.query("SELECT status::text AS status FROM tenant_memberships WHERE id = $1 FOR UPDATE", [membershipId]);
      if (!cur.rows[0]) throw new DomainError("NOT_FOUND", "Хэрэглэгч олдсонгүй.");

      if (input.is_active === false) {
        // Last active admin guard: member holds an admin role and no other active admin exists
        const adminRoles = await c.query(
          `SELECT 1 FROM membership_roles mr JOIN roles r ON r.id = mr.role_id
            WHERE mr.membership_id = $1 AND r.code IN ('TENANT_ADMIN','TENANT_OWNER') LIMIT 1`,
          [membershipId],
        );
        if (adminRoles.rows.length > 0) {
          const others = await c.query(
            `SELECT 1 FROM membership_roles mr
               JOIN roles r ON r.id = mr.role_id
               JOIN tenant_memberships tm ON tm.id = mr.membership_id AND tm.tenant_id = mr.tenant_id
              WHERE r.code IN ('TENANT_ADMIN','TENANT_OWNER')
                AND mr.membership_id <> $1 AND tm.status = 'ACTIVE' LIMIT 1`,
            [membershipId],
          );
          if (others.rows.length === 0) {
            throw new DomainError("POLICY_BLOCKED", "Сүүлчийн идэвхтэй админыг идэвхгүй болгохгүй.");
          }
        }
        await c.query(
          "UPDATE tenant_memberships SET status = 'DEACTIVATED', deactivated_at = now() WHERE id = $1",
          [membershipId],
        );
        // Kill sessions of the deactivated user
        await c.query(
          "UPDATE auth_sessions SET revoked_at = now() WHERE user_id = (SELECT user_id FROM tenant_memberships WHERE id = $1) AND revoked_at IS NULL",
          [membershipId],
        );
      } else if (input.is_active === true) {
        await c.query(
          "UPDATE tenant_memberships SET status = 'ACTIVE', deactivated_at = NULL WHERE id = $1",
          [membershipId],
        );
      }

      if (input.role_codes) {
        await c.query("DELETE FROM membership_roles WHERE tenant_id = $1 AND membership_id = $2", [tenantId, membershipId]);
        for (const code of input.role_codes) {
          const roleId = (await c.query("SELECT id FROM roles WHERE code = $1 AND tenant_id = $2", [code, tenantId])).rows[0]?.id;
          if (roleId) {
            await c.query("INSERT INTO membership_roles (tenant_id, membership_id, role_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [tenantId, membershipId, roleId]);
          }
        }
        this.permissions.invalidate(tenantId, membershipId);
      }
      if (input.is_active === false) this.permissions.invalidate(tenantId, membershipId);
      await this.audit.recordFromContext(c, {
        tenantId,
        action: input.is_active === false ? "admin.user.deactivated" : input.is_active === true ? "admin.user.reactivated" : "admin.user.roles_changed",
        entityType: "tenant_membership",
        entityId: membershipId,
        after: { is_active: input.is_active ?? null, role_codes: input.role_codes ?? null },
      });
      return { ok: true };
    });
  }

  async listInvites(tenantId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const { rows } = await c.query(
        `SELECT mi.id, u.email::text AS email, tm.display_name, mi.expires_at,
                (mi.used_at IS NOT NULL) AS used, (mi.revoked_at IS NOT NULL) AS revoked
           FROM membership_invites mi
           JOIN tenant_memberships tm ON tm.id = mi.membership_id AND tm.tenant_id = mi.tenant_id
           JOIN users u ON u.id = tm.user_id
          WHERE mi.used_at IS NULL AND mi.revoked_at IS NULL
          ORDER BY mi.expires_at`,
      );
      return rows;
    });
  }

  async cancelInvite(tenantId: string, inviteId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const { rows } = await c.query(
        "UPDATE membership_invites SET revoked_at = now() WHERE id = $1 AND used_at IS NULL AND revoked_at IS NULL RETURNING id",
        [inviteId],
      );
      if (rows.length === 0) throw new DomainError("NOT_FOUND", "Урилга олдсонгүй эсвэл аль хэдийн дууссан.");
      await this.audit.recordFromContext(c, {
        tenantId,
        action: "admin.invite.cancelled",
        entityType: "membership_invite",
        entityId: inviteId,
      });
      return { ok: true };
    });
  }

  async listAuditLogs(tenantId: string, from?: string, to?: string, actorId?: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const { rows } = await c.query(
        `SELECT id, actor_id, actor_role, action, entity_type, entity_id, before_json, after_json, reason, created_at
           FROM audit_logs
          WHERE ($1::timestamptz IS NULL OR created_at >= $1)
            AND ($2::timestamptz IS NULL OR created_at < $2)
            AND ($3::uuid IS NULL OR actor_id = $3)
          ORDER BY created_at DESC LIMIT 200`,
        [from ?? null, to ?? null, actorId ?? null],
      );
      return rows;
    });
  }
}
