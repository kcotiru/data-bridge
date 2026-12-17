import { Body, Controller, Delete, Get, HttpCode, Param, Patch, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { type AuthUser, CurrentUser } from "../auth/decorators";
import { ZodPipe } from "../common/zod.pipe";
import { Role } from "../generated/prisma/client";
import { OrgMemberGuard } from "./org-member.guard";
import { OrgsService } from "./orgs.service";
import { Org, type OrgContext, Roles } from "./roles.decorator";

const renameSchema = z.strictObject({ name: z.string().trim().min(1).max(100) });
const roleSchema = z.strictObject({ role: z.enum(Role) });

@UseGuards(OrgMemberGuard)
@Controller("orgs/:orgId")
export class OrgsController {
  constructor(private readonly orgs: OrgsService) {}

  @Get()
  get(@CurrentUser() user: AuthUser, @Org() org: OrgContext) {
    return this.orgs.get(user.id, org);
  }

  @Roles("OWNER")
  @Patch()
  rename(@Org() org: OrgContext, @Body(new ZodPipe(renameSchema)) body: z.infer<typeof renameSchema>) {
    return this.orgs.rename(org, body.name);
  }

  @Get("members")
  members(@Org() org: OrgContext) {
    return this.orgs.members(org);
  }

  @Patch("members/:userId")
  changeRole(
    @CurrentUser() user: AuthUser,
    @Org() org: OrgContext,
    @Param("userId") userId: string,
    @Body(new ZodPipe(roleSchema)) body: z.infer<typeof roleSchema>,
  ) {
    return this.orgs.changeRole(user.id, org, userId, body.role);
  }

  @Delete("members/:userId")
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Org() org: OrgContext, @Param("userId") userId: string) {
    await this.orgs.remove(user.id, org, userId);
  }
}
