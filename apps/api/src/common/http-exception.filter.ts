import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from "@nestjs/common";
import type { Response } from "express";

// Every error leaves as { statusCode, code, message, details? }. Throw e.g.
// new ConflictException({ code: "EMAIL_TAKEN", message: "..." }); code defaults to the status name.
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly log = new Logger("HttpExceptionFilter");

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (!(exception instanceof HttpException)) {
      this.log.error(exception instanceof Error ? exception.stack : String(exception));
      res.status(500).json({ statusCode: 500, code: "INTERNAL_ERROR", message: "Internal server error" });
      return;
    }
    const statusCode = exception.getStatus();
    const body = exception.getResponse();
    const o = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
    const code = typeof o.code === "string" ? o.code : (HttpStatus[statusCode] ?? "ERROR");
    const message = typeof o.message === "string" ? o.message : exception.message;
    res.status(statusCode).json({ statusCode, code, message, ...(o.details !== undefined && { details: o.details }) });
  }
}
