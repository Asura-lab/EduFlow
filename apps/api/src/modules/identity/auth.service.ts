import { Inject, Injectable } from "@nestjs/common";
import { randomBytes, createHash } from "node:crypto";
import { hash, verify, Algorithm } from "@node-rs/argon2";
import { Pool, type PoolClient } from "pg";
import { DomainError } from "@eduflow/shared";
import { signJwt, JwtPayload } from "./jwt.js";
import { PG_POOL } from "../../common/pg-pool.token.js";

// Argon2id parameters (OWASP 2024 minimum: m=19456 KiB, t=2, p=1)
const ARGON2_OPTS = { algorithm: Algorithm.Argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
const ACCESS_TTL_SECONDS = 15 * 60;

const sha256 = (token: string) => createHash("sha256").update(token, "utf8").digest(); // BYTEA

export interface LoginResult {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string; fullName: string; mustChangePassword: boolean };
  membership: { id: string; tenantId: string; roles: string[] };
}

@Injectable()
export class AuthService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async login(email: string, password: string): Promise<LoginResult> {
    const client = await this.pool.connect();
    try {
      // users/auth_sessions are global (no tenant_id), no RLS GUC needed here
      const userRes = await client.query<{
        id: string;
        email: string;
        password_hash: string | null;
        full_name: string;
        must_change_password: boolean;
      }>("SELECT id, email::text AS email, password_hash, full_name, must_change_password FROM users WHERE email = $1", [email]);
      const user = userRes.rows[0];
      if (!user?.password_hash) {
        // Uniform error: do not reveal whether the email exists
        throw new DomainError("UNAUTHORIZED", "Имэйл эсвэл нууц үг буруу.");
      }
      const ok = await verify(user.password_hash, password).catch(() => false);
      if (!ok) {
        throw new DomainError("UNAUTHORIZED", "Имэйл эсвэл нууц үг буруу.");
      }

      const mRes = await client.query<{ id: string; tenant_id: string; status: string }>(
        "SELECT id, tenant_id, status::text AS status FROM tenant_memberships WHERE user_id = $1 AND status IN ('ACTIVE','INVITED') ORDER BY status LIMIT 1",
        [user.id],
      );
      const membership = mRes.rows[0];
      if (!membership) {
        throw new DomainError("FORBIDDEN", "Идэвхтэй гишүүнчлэл олдсонгүй.");
      }
      // INVITED members may log in only to reach the forced password change;
      // a JWT-protected session with must_change_password=true cannot open the app.
      if (membership.status === "INVITED" && !user.must_change_password) {
        throw new DomainError("FORBIDDEN", "Урилга хүлээгдэж байна. Түр нууц үгээр нэвтэрч нууц үгээ үүсгээрэй.");
      }

      await client.query("UPDATE users SET last_login_at = now() WHERE id = $1", [user.id]);

      const roles = await this.loadRoles(client, membership.tenant_id, membership.id);
      const { accessToken, refreshToken } = await this.issueTokens(
        client,
        user.id,
        membership.tenant_id,
        membership.id,
        roles,
      );
      return {
        accessToken,
        refreshToken,
        user: { id: user.id, email: user.email, fullName: user.full_name, mustChangePassword: user.must_change_password },
        membership: { id: membership.id, tenantId: membership.tenant_id, roles },
      };
    } finally {
      client.release();
    }
  }

  async refresh(refreshToken: string): Promise<LoginResult> {
    const tokenHash = sha256(refreshToken);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const sessRes = await client.query<{
        id: string;
        user_id: string;
        expires_at: Date;
        revoked_at: Date | null;
      }>(
        "SELECT id, user_id, expires_at, revoked_at FROM auth_sessions WHERE refresh_token_hash = $1 FOR UPDATE",
        [tokenHash],
      );
      const session = sessRes.rows[0];
      if (!session) {
        throw new DomainError("UNAUTHORIZED", "Сесс олдсонгүй.");
      }
      if (session.revoked_at) {
        // Reuse of a rotated token: revoke the whole chain (all sessions of this user)
        await client.query("UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [
          session.user_id,
        ]);
        await client.query("COMMIT");
        throw new DomainError("UNAUTHORIZED", "Token дахин хэрэглэгдсэн тул бүх сесс хаагдав.");
      }
      if (session.expires_at.getTime() < Date.now()) {
        await client.query("UPDATE auth_sessions SET revoked_at = now() WHERE id = $1", [session.id]);
        await client.query("COMMIT");
        throw new DomainError("TOKEN_EXPIRED", "Refresh token хугацаа дууссан.");
      }

      const userRes = await client.query<{ email: string; full_name: string; must_change_password: boolean }>(
        "SELECT email::text AS email, full_name, must_change_password FROM users WHERE id = $1",
        [session.user_id],
      );
      const user = userRes.rows[0];
      const mRes = await client.query<{ id: string; tenant_id: string }>(
        "SELECT id, tenant_id FROM tenant_memberships WHERE user_id = $1 AND status = 'ACTIVE' LIMIT 1",
        [session.user_id],
      );
      const membership = mRes.rows[0];
      if (!membership || !user) {
        await client.query("COMMIT");
        throw new DomainError("FORBIDDEN", "Идэвхтэй гишүүнчлэл олдсонгүй.");
      }

      // Rotate: revoke old, create new
      await client.query("UPDATE auth_sessions SET revoked_at = now() WHERE id = $1", [session.id]);
      const roles = await this.loadRoles(client, membership.tenant_id, membership.id);
      const { accessToken, refreshToken: newRefresh } = await this.issueTokens(
        client,
        session.user_id,
        membership.tenant_id,
        membership.id,
        roles,
      );
      await client.query("COMMIT");
      return {
        accessToken,
        refreshToken: newRefresh,
        user: { id: session.user_id, email: user.email, fullName: user.full_name, mustChangePassword: user.must_change_password },
        membership: { id: membership.id, tenantId: membership.tenant_id, roles },
      };
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }

  async logout(refreshToken: string): Promise<void> {
    await this.pool.query(
      "UPDATE auth_sessions SET revoked_at = now() WHERE refresh_token_hash = $1 AND revoked_at IS NULL",
      [sha256(refreshToken)],
    );
  }

  async acceptInvite(token: string, tempPassword: string, password: string): Promise<{ userId: string; tenantId: string }> {
    const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      // Invites are tenant-scoped + RLS-protected; GUC set from the invite row itself
      const invRes = await client.query<{
        id: string;
        tenant_id: string;
        membership_id: string;
        expires_at: Date;
        used_at: Date | null;
        revoked_at: Date | null;
      }>(
        "SELECT id, tenant_id, membership_id, expires_at, used_at, revoked_at FROM membership_invites WHERE token_hash = $1 FOR UPDATE",
        [tokenHash],
      );
      const invite = invRes.rows[0];
      if (!invite) {
        throw new DomainError("NOT_FOUND", "Урилга олдсонгүй.");
      }
      await client.query("SELECT set_config('app.current_tenant_id', $1, false)", [invite.tenant_id]);
      if (invite.used_at || invite.revoked_at || invite.expires_at.getTime() < Date.now()) {
        throw new DomainError("INVALID_STATE_TRANSITION", "Урилга хүчингүй эсвэл аль хэдийн ашигласан.");
      }

      const mRes = await client.query<{ user_id: string; status: string; password_hash: string | null }>(
        "SELECT tm.user_id, tm.status::text AS status, u.password_hash FROM tenant_memberships tm JOIN users u ON u.id = tm.user_id WHERE tm.id = $1 AND tm.tenant_id = $2 FOR UPDATE",
        [invite.membership_id, invite.tenant_id],
      );
      const membership = mRes.rows[0];
      if (!membership) {
        throw new DomainError("NOT_FOUND", "Гишүүнчлэл олдсонгүй.");
      }

      // The emailed temp password proves the recipient got the email: entering it
      // here is the acceptance act. Then the user sets their own password.
      if (!membership.password_hash || !(await verify(membership.password_hash, tempPassword).catch(() => false))) {
        throw new DomainError("UNAUTHORIZED", "Түр нууц үг буруу. Имэйл ирсэн түр нууц үгээ оруулна уу.");
      }

      const passwordHash = await hash(password, ARGON2_OPTS);

      if (membership.status === "INVITED") {
        await client.query(
          "UPDATE tenant_memberships SET status = 'ACTIVE', joined_at = now(), updated_at = now() WHERE id = $1",
          [invite.membership_id],
        );
      }
      await client.query("UPDATE users SET password_hash = $1, must_change_password = false, updated_at = now() WHERE id = $2", [
        passwordHash,
        membership.user_id,
      ]);
      await client.query("UPDATE membership_invites SET used_at = now() WHERE id = $1", [invite.id]);
      await client.query("COMMIT");
      return { userId: membership.user_id, tenantId: invite.tenant_id };
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }

  // First-login password change: verify the current (temp) password, set the
  // user's own, clear must_change_password. Requires an active session.
  async changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
    const client = await this.pool.connect();
    try {
      const uRes = await client.query<{ password_hash: string | null }>(
        "SELECT password_hash FROM users WHERE id = $1",
        [userId],
      );
      const user = uRes.rows[0];
      if (!user?.password_hash) {
        throw new DomainError("NOT_FOUND", "Хэрэглэгч олдсонгүй.");
      }
      const ok = await verify(user.password_hash, currentPassword).catch(() => false);
      if (!ok) {
        throw new DomainError("UNAUTHORIZED", "Одоогийн нууц үг буруу.");
      }
      const newPasswordHash = await hash(newPassword, ARGON2_OPTS);
      await client.query("UPDATE users SET password_hash = $1, must_change_password = false, updated_at = now() WHERE id = $2", [
        newPasswordHash,
        userId,
      ]);
      // First-login activation: INVITED membership becomes ACTIVE once the user
      // sets their own password. Also consume any pending invites.
      await client.query(
        "UPDATE tenant_memberships SET status = 'ACTIVE', joined_at = now(), updated_at = now() WHERE user_id = $1 AND status = 'INVITED'",
        [userId],
      );
      await client.query(
        "UPDATE membership_invites SET used_at = now() WHERE membership_id IN (SELECT id FROM tenant_memberships WHERE user_id = $1) AND used_at IS NULL AND revoked_at IS NULL",
        [userId],
      );
    } finally {
      client.release();
    }
  }

  async me(payload: JwtPayload): Promise<Record<string, unknown>> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.current_tenant_id', $1, false)", [payload.tenantId]);
      const userRes = await client.query(
        "SELECT id, email::text AS email, full_name, locale, mfa_enabled FROM users WHERE id = $1",
        [payload.sub],
      );
      const mRes = await client.query(
        `SELECT id, tenant_id, display_name, status::text AS status, is_top_manager
           FROM tenant_memberships WHERE id = $1 AND tenant_id = $2`,
        [payload.membershipId, payload.tenantId],
      );
      await client.query("COMMIT");
      const perms = await this.permissionsFor(payload);
      return { user: userRes.rows[0] ?? null, membership: mRes.rows[0] ?? null, permissions: perms };
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }

  private async permissionsFor(payload: JwtPayload): Promise<string[]> {
    // avoid circular dependency on PermissionsService: direct cached-free query
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.current_tenant_id', $1, false)", [payload.tenantId]);
      const { rows } = await client.query<{ permission_key: string }>(
        `SELECT DISTINCT rp.permission_key
           FROM membership_roles mr
           JOIN role_permissions rp ON rp.role_id = mr.role_id
          WHERE mr.tenant_id = $1 AND mr.membership_id = $2`,
        [payload.tenantId, payload.membershipId],
      );
      await client.query("COMMIT");
      return rows.map((r) => r.permission_key);
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }

  private async loadRoles(
    client: PoolClient,
    tenantId: string,
    membershipId: string,
  ): Promise<string[]> {
    await client.query("SELECT set_config('app.current_tenant_id', $1, false)", [tenantId]);
    const { rows } = await client.query<{ code: string }>(
      `SELECT r.code FROM membership_roles mr JOIN roles r ON r.id = mr.role_id
        WHERE mr.tenant_id = $1 AND mr.membership_id = $2`,
      [tenantId, membershipId],
    );
    await client.query("RESET app.current_tenant_id");
    return rows.map((r) => r.code);
  }

  private async issueTokens(
    client: PoolClient,
    userId: string,
    tenantId: string,
    membershipId: string,
    roles: string[],
  ): Promise<{ accessToken: string; refreshToken: string }> {
    const secret = process.env.JWT_SECRET;
    if (!secret) {
      throw new DomainError("UNAUTHORIZED", "Серверийн тохиргоо буруу.");
    }
    const accessToken = signJwt({ sub: userId, membershipId, tenantId, roles }, secret, ACCESS_TTL_SECONDS);
    const refreshToken = randomBytes(32).toString("base64url"); // 256-bit opaque
    await client.query(
      `INSERT INTO auth_sessions (id, user_id, refresh_token_hash, expires_at)
       VALUES (gen_random_uuid(), $1, $2, now() + interval '30 days')`,
      [userId, sha256(refreshToken)],
    );
    return { accessToken, refreshToken };
  }
}
