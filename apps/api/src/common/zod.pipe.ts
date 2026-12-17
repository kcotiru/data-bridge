import { BadRequestException, PipeTransform } from "@nestjs/common";
import type { ZodType } from "zod";

// Usage: @Body(new ZodPipe(schema)). Use z.strictObject so unknown fields are rejected.
export class ZodPipe implements PipeTransform {
  constructor(private readonly schema: ZodType) {}

  transform(value: unknown) {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException({
        code: "VALIDATION_FAILED",
        message: "Request validation failed",
        details: result.error.issues,
      });
    }
    return result.data;
  }
}
