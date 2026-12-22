import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { ZodPipe } from "../common/zod.pipe";
import { tz } from "../imports/imports.service";
import { OrgMemberGuard } from "../orgs/org-member.guard";
import { Org, type OrgContext } from "../orgs/roles.decorator";
import { DashboardService } from "./dashboard.service";

const query = z.strictObject({ tz });

// Any role (spec section 8); a non-member gets 404 from the guard.
@UseGuards(OrgMemberGuard)
@Controller("orgs/:orgId/dashboard")
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  get(@Org() org: OrgContext, @Query(new ZodPipe(query)) q: z.infer<typeof query>) {
    return this.dashboard.get(org, q.tz);
  }
}
