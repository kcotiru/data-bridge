import { createParamDecorator, ExecutionContext, SetMetadata } from "@nestjs/common";
import type { Request } from "express";

export type AuthUser = { id: string; email: string; name: string };
export type AuthedRequest = Request & { user: AuthUser; sessionId: string };

export const IS_PUBLIC = "isPublic";
// Skips the global SessionGuard.
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest<AuthedRequest>().user,
);
