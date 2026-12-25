import { ArgumentMetadata, Injectable, PipeTransform } from "@nestjs/common";
import { DomainError } from "@eduflow/shared";
import type { ZodType } from "zod";

@Injectable()
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}

  transform(value: unknown, _metadata: ArgumentMetadata): T {
    const result = this.schema.safeParse(value);
    if (result.success) return result.data;
    throw new DomainError(
      "VALIDATION_ERROR",
      "Request validation failed",
      { issues: result.error.issues },
    );
  }
}
