import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { PrismaService } from "../prisma.service";
import { hashToken, SESSION_COOKIE } from "./auth.service";
import { AuthedRequest, IS_PUBLIC } from "./decorators";

// Global (APP_GUARD): every route needs a live session unless marked @Public().
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext) {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const token: unknown = req.cookies?.[SESSION_COOKIE];
    const session =
      typeof token === "string" && token.length > 0 && token.length <= 128
        ? await this.prisma.session.findUnique({
            where: { tokenHash: hashToken(token) },
            include: { user: { select: { id: true, email: true, name: true } } },
          })
        : null;
    if (!session || session.expiresAt <= new Date()) {
      throw new UnauthorizedException({ code: "UNAUTHENTICATED", message: "Not signed in" });
    }
    req.user = session.user;
    req.sessionId = session.id;
    return true;
  }
}
