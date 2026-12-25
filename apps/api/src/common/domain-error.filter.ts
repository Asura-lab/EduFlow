import { ArgumentsHost, Catch, ExceptionFilter, Inject, Injectable } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { DomainError } from "@eduflow/shared";
import { randomUUID } from "node:crypto";
import { Logger } from "pino";
import { PINO_LOGGER } from "./logger.token.js";
import { TenantContextService } from "./tenant-context.service.js";

interface ErrorBody {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
    request_id: string;
  };
}

@Catch()
@Injectable()
export class DomainErrorFilter implements ExceptionFilter {
  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly tenantContext: TenantContextService,
    @Inject(PINO_LOGGER) private readonly logger: Logger,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const { httpAdapter } = this.adapterHost;
    const isHttp = host.getType() === "http";
    const requestId = this.tenantContext.context?.requestId ?? randomUUID();

    let status: number;
    let body: ErrorBody;

    if (exception instanceof DomainError) {
      status = exception.httpStatus;
      body = {
        error: {
          code: exception.code,
          message: exception.message,
          ...(exception.details ? { details: exception.details } : {}),
          request_id: requestId,
        },
      };
    } else {
      // Never leak internals to clients; full detail goes to logs only.
      this.logger.error(
        { err: exception, requestId },
        "Unhandled exception mapped to 500 INTERNAL_ERROR",
      );
      status = 500;
      body = {
        error: {
          code: "INTERNAL_ERROR",
          message: "Internal server error",
          request_id: requestId,
        },
      };
    }

    if (!isHttp) {
      return;
    }
    const response = host.switchToHttp().getResponse();
    httpAdapter.reply(response, body, status);
  }
}
