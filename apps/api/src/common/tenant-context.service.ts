import { Injectable } from "@nestjs/common";
import { AsyncLocalStorage } from "node:async_hooks";
import { DomainError } from "@eduflow/shared";

export interface TenantContext {
  tenantId: string;
  membershipId: string;
  requestId: string;
  actorRole?: string | null;
  ip?: string | null;
}

@Injectable()
export class TenantContextService {
  private readonly als = new AsyncLocalStorage<TenantContext>();

  run<T>(ctx: TenantContext, fn: () => T): T {
    return this.als.run(ctx, fn);
  }

  get context(): TenantContext | undefined {
    return this.als.getStore();
  }

  // Auth middleware populates context before handlers; missing context = unauthenticated request.
  require(): TenantContext {
    const ctx = this.als.getStore();
    if (!ctx) throw new DomainError("UNAUTHORIZED", "Request has no tenant context");
    return ctx;
  }
}
