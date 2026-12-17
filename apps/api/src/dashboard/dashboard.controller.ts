import { Controller, Get, UseGuards } from "@nestjs/common";
import { OrgMemberGuard } from "../orgs/org-member.guard";
import { Org, type OrgContext } from "../orgs/roles.decorator";
import { DashboardService } from "./dashboard.service";

// Any role (spec section 8); a non-member gets 404 from the guard.
@UseGuards(OrgMemberGuard)
@Controller("orgs/:orgId/dashboard")
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  get(@Org() org: OrgContext) {
    return this.dashboard.get(org);
  }
}
