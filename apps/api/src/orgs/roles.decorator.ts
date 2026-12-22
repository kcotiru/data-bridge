import { createParamDecorator, ExecutionContext, SetMetadata } from "@nestjs/common";
import type { AuthedRequest } from "../auth/decorators";
import type { Role } from "../generated/prisma/client";

export type OrgContext = { orgId: string; role: Role; userId: string };
export type OrgRequest = AuthedRequest & { org: OrgContext };

export const ROLES = "roles";
// Checked by OrgMemberGuard: a member without one of these roles gets 403.
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

// Set by OrgMemberGuard, so only valid on routes it guards.
export const Org = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): OrgContext => ctx.switchToHttp().getRequest<OrgRequest>().org,
);
