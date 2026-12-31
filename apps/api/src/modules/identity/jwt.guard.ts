import { CanActivate, ExecutionContext, Inject, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { DomainError } from "@eduflow/shared";
import { Pool } from "pg";
import { verifyJwt, JwtPayload } from "./jwt.js";
import { PERMISSIONS_KEY } from "./roles.decorator.js";
import { PermissionsService } from "./permissions.service.js";
import { PG_POOL } from "../../common/pg-pool.token.js";

export interface AuthenticatedRequest extends FastifyRequest {
  user: JwtPayload;
}

// FastifyRequest type reference kept loose to avoid importing the whole fastify module here
type FastifyRequest = { headers: Record<string, string | string[] | undefined> } & {
  raw?: unknown;
};

@Injectable()
export class JwtGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(PermissionsService) private readonly permissions: PermissionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const req = context.switchToHttp().getRequest<AuthenticatedRequest & Record<string, unknown>>();
    const auth = req.headers?.authorization;
    const token = typeof auth === "string" && auth.startsWith("Bearer ") ? auth.slice(7) : null;
    if (!token) {
      throw new DomainError("UNAUTHORIZED", "Нэвтрээгүй хүсэлт.");
    }
    const secret = process.env.JWT_SECRET;
    if (!secret) {
      throw new DomainError("UNAUTHORIZED", "Серверийн тохиргоо буруу.");
    }
    const payload = verifyJwt(token, secret);
    if (!payload) {
      throw new DomainError("TOKEN_EXPIRED", "Token хүчингүй эсвэл хугацаа дууссан.");
    }
    // Membership must still be ACTIVE (suspension/deactivation takes effect immediately).
    // INVITED members with must_change_password=true may only reach the forced
    // password change; every other route is denied until they activate.
    const { rows } = await this.pool.query<{ status: string; must_change_password: boolean }>(
      "SELECT tm.status::text AS status, u.must_change_password FROM tenant_memberships tm JOIN users u ON u.id = tm.user_id WHERE tm.id = $1 AND tm.tenant_id = $2",
      [payload.membershipId, payload.tenantId],
    );
    const membership = rows[0];
    if (!membership || (membership.status !== "ACTIVE" && !(membership.status === "INVITED" && membership.must_change_password))) {
      throw new DomainError("FORBIDDEN", "Гишүүнчлэл идэвхгүй байна.");
    }
    if (membership.status === "INVITED" && required && required.length > 0) {
      throw new DomainError("FORBIDDEN", "Эхлээд өөрийн нууц үгээ үүсгэнэ үү.");
    }
    req.user = payload;

    if (required && required.length > 0) {
      const perms = await this.permissions.getPermissions(payload.tenantId, payload.membershipId);
      // Any-of semantics (spec `task:read_*` style): at least one listed permission grants access.
      const hasAny = required.some((p) => perms.includes(p));
      if (!hasAny) {
        throw new DomainError("FORBIDDEN", "Эрх хүрэлцэхгүй.", { permission: required[0] });
      }
    }
    return true;
  }
}
