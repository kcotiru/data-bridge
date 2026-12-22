import { CanActivate, ExecutionContext, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Role } from "../generated/prisma/client";
import { PrismaService } from "../prisma.service";
import { type OrgRequest, ROLES } from "./roles.decorator";

// Use on every controller under orgs/:orgId (spec section 8). Runs after the global SessionGuard.
// Not a member -> 404 so the org's existence is not revealed; member with the wrong role -> 403.
@Injectable()
export class OrgMemberGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<OrgRequest>();
    const param: unknown = req.params.orgId;
    const orgId = typeof param === "string" ? param : "";
    const membership =
      orgId &&
      (await this.prisma.membership.findUnique({
        where: { userId_orgId: { userId: req.user.id, orgId } },
        select: { role: true },
      }));
    if (!membership) throw new NotFoundException({ code: "NOT_FOUND", message: "Organization not found" });
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, [ctx.getHandler(), ctx.getClass()]);
    if (roles && !roles.includes(membership.role)) {
      throw new ForbiddenException({ code: "FORBIDDEN", message: "Your role does not allow this action" });
    }
    req.org = { orgId, role: membership.role, userId: req.user.id };
    return true;
  }
}
