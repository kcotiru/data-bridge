import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Req, Res, UseGuards } from "@nestjs/common";
import { SkipThrottle, Throttle, ThrottlerGuard } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { z } from "zod";
import { CurrentUser, type AuthUser } from "../auth/decorators";
import { ZodPipe } from "../common/zod.pipe";
import { config } from "../config";
import { OrgMemberGuard } from "../orgs/org-member.guard";
import { Org, type OrgContext, type OrgRequest } from "../orgs/roles.decorator";
import { importConfigSchema } from "./config.schema";
import { type ErrorsQuery, errorsQuery, type HistoryQuery, historyQuery, ImportsService } from "./imports.service";

const configBody = z.strictObject({ config: importConfigSchema });
type ConfigBody = z.infer<typeof configBody>;
// Keyed by user, not req.ip (see auth.controller.ts: behind the Next rewrite every user shares one IP).
const byUser = (req: unknown) => (req as OrgRequest).user.id;

@UseGuards(OrgMemberGuard)
@Controller("orgs/:orgId/imports")
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  @Get()
  history(@Org() org: OrgContext, @Query(new ZodPipe(historyQuery)) q: HistoryQuery) {
    return this.imports.history(org, q);
  }

  @Get(":id")
  detail(@Org() org: OrgContext, @Param("id") id: string) {
    return this.imports.detail(org, id);
  }

  @Get(":id/errors")
  errors(@Org() org: OrgContext, @Param("id") id: string, @Query(new ZodPipe(errorsQuery)) q: ErrorsQuery) {
    return this.imports.errors(org, id, q);
  }

  // Each download holds an S3 socket while it streams: throttled per user here, and capped in flight in the service.
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: () => config.csvRateLimit, ttl: 60_000, getTracker: byUser } })
  @SkipThrottle({ ip: true })
  @Get(":id/failed-rows.csv")
  failedRows(@Org() org: OrgContext, @CurrentUser() user: AuthUser, @Param("id") id: string, @Res() res: Response) {
    return this.imports.streamFailedRows(org, user.id, id, res);
  }

  // Drafts only; any role, like the rest of the import flow (spec section 8).
  @Delete(":id")
  @HttpCode(204)
  async remove(@Org() org: OrgContext, @Param("id") id: string) {
    await this.imports.remove(org, id);
  }

  // Multipart: datasetId then file (any role). The only route the jsonOnly gate lets multipart through.
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: () => config.uploadRateLimit, ttl: 60_000, getTracker: byUser } })
  @SkipThrottle({ ip: true })
  @Post()
  upload(@Org() org: OrgContext, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.imports.upload(org, user.id, req);
  }

  @Put(":id/config")
  saveConfig(@Org() org: OrgContext, @Param("id") id: string, @Body(new ZodPipe(configBody)) body: ConfigBody) {
    return this.imports.saveConfig(org, id, body.config);
  }

  @Post(":id/validate")
  @HttpCode(202)
  validate(@Org() org: OrgContext, @Param("id") id: string) {
    return this.imports.validate(org, id);
  }

  @Post(":id/confirm")
  @HttpCode(202)
  confirm(@Org() org: OrgContext, @Param("id") id: string) {
    return this.imports.confirm(org, id);
  }

  @Post(":id/cancel")
  @HttpCode(200)
  cancel(@Org() org: OrgContext, @Param("id") id: string) {
    return this.imports.cancel(org, id);
  }

  @Post(":id/retry")
  @HttpCode(202)
  retry(@Org() org: OrgContext, @Param("id") id: string) {
    return this.imports.retry(org, id);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: () => config.previewRateLimit, ttl: 60_000, getTracker: byUser } })
  @SkipThrottle({ ip: true })
  @Post(":id/preview")
  @HttpCode(200)
  preview(@Org() org: OrgContext, @Param("id") id: string, @Body(new ZodPipe(configBody)) body: ConfigBody) {
    return this.imports.preview(org, id, body.config);
  }
}
