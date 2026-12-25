import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from "@nestjs/common";
import { DomainError } from "@eduflow/shared";

// Structural types: fastify is a transitive dep under pnpm, so no direct import.
interface ReplyLike {
  status(code: number): { send(body: unknown): void };
}
interface RequestLike {
  id: string | number;
}

@Catch()
export class DomainExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const reply = ctx.getResponse<ReplyLike>();
    const request = ctx.getRequest<RequestLike>();
    const requestId = String(request?.id ?? "");

    if (exception instanceof DomainError) {
      reply.status(exception.httpStatus).send({
        error: {
          code: exception.code,
          message: exception.message,
          details: exception.details ?? {},
          request_id: requestId,
        },
      });
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const message =
        typeof body === "string"
          ? body
          : ((body as Record<string, unknown>).message ?? exception.message);
      reply.status(status).send({
        error: {
          code: (body as Record<string, unknown>).code ?? "HTTP_ERROR",
          message,
          details: typeof body === "object" ? body : {},
          request_id: requestId,
        },
      });
      return;
    }

    // Never leak internals to the client; log server-side only.
    console.error("Unhandled exception", exception);
    reply.status(HttpStatus.INTERNAL_SERVER_ERROR).send({
      error: {
        code: "INTERNAL_ERROR",
        message: "Internal server error",
        details: {},
        request_id: requestId,
      },
    });
  }
}
