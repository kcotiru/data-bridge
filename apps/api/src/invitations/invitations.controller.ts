import { Body, Controller, Delete, Get, HttpCode, Param, Post, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { type AuthUser, CurrentUser, Public } from "../auth/decorators";
import { ZodPipe } from "../common/zod.pipe";
import { Role } from "../generated/prisma/client";
import { OrgMemberGuard } from "../orgs/org-member.guard";
import { Org, type OrgContext, Roles } from "../orgs/roles.decorator";
import { InvitationsService } from "./invitations.service";

const createSchema = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  role: z.enum(Role),
});

@UseGuards(OrgMemberGuard)
@Roles("OWNER", "ADMIN")
@Controller("orgs/:orgId/invitations")
export class OrgInvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Post()
  create(
    @CurrentUser() user: AuthUser,
    @Org() org: OrgContext,
    @Body(new ZodPipe(createSchema)) body: z.infer<typeof createSchema>,
  ) {
    return this.invitations.create(user.id, org, body.email, body.role);
  }

  @Get()
  list(@Org() org: OrgContext) {
    return this.invitations.list(org);
  }

  @Delete(":id")
  @HttpCode(204)
  async revoke(@Org() org: OrgContext, @Param("id") id: string) {
    await this.invitations.revoke(org, id);
  }
}

@Controller("invitations/:token")
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Public()
  @Get()
  preview(@Param("token") token: string) {
    return this.invitations.preview(token);
  }

  @Post("accept")
  accept(@CurrentUser() user: AuthUser, @Param("token") token: string) {
    return this.invitations.accept(user, token);
  }
}
