import { BadRequestException, PipeTransform } from "@nestjs/common";
import type { ZodType } from "zod";

// Usage: @Body(new ZodPipe(schema)). Use z.strictObject so unknown fields are rejected.
// details is { issues: [{ path: "fields.0.key", message, code }] }; other VALIDATION_FAILED errors use { reason }.
export class ZodPipe implements PipeTransform {
  constructor(private readonly schema: ZodType) {}

  transform(value: unknown) {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException({
        code: "VALIDATION_FAILED",
        message: "Request validation failed",
        details: { issues: result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message, code: i.code })) },
      });
    }
    return result.data;
  }
}
