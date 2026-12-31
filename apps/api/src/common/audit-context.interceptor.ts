import { CallHandler, ExecutionContext, Inject, Injectable, NestInterceptor } from "@nestjs/common";
import { Observable } from "rxjs";
import { randomUUID } from "node:crypto";
import { TenantContextService } from "./tenant-context.service.js";
import { primaryRole } from "./audit.service.js";

// Populates the request ALS (tenant, actor, role, ip, requestId) so every
// downstream audit write carries the same context without threading req
// through each service signature. Runs after JwtGuard (guards precede
// interceptors), so req.user is set for authenticated routes.
@Injectable()
export class AuditContextInterceptor implements NestInterceptor {
  constructor(
    @Inject(TenantContextService) private readonly tenantContext: TenantContextService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== "http") return next.handle();
    const req = context.switchToHttp().getRequest<{
      user?: { tenantId?: string; membershipId?: string; roles?: string[] };
      ip?: string;
      headers?: Record<string, string | string[] | undefined>;
      id?: string;
    }>();
    const user = req?.user;
    const fwd = req?.headers?.["x-forwarded-for"];
    const ip = req?.ip ?? (Array.isArray(fwd) ? fwd[0] : fwd);
    const requestId = req?.id && req.id.length > 0 ? req.id : randomUUID();
    return new Observable((sub) => {
      const subscription = this.tenantContext.run(
        {
          tenantId: user?.tenantId ?? "",
          membershipId: user?.membershipId ?? "",
          requestId,
          actorRole: primaryRole(user?.roles ?? []),
          ip: typeof ip === "string" ? ip : null,
        },
        () => next.handle().subscribe(sub),
      );
      return () => subscription.unsubscribe();
    });
  }
}
