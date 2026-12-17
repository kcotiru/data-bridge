import { Body, Controller, Get, HttpCode, Patch, Post, Req, Res, UseGuards } from "@nestjs/common";
import { SkipThrottle, Throttle, ThrottlerGuard } from "@nestjs/throttler";
import type { CookieOptions, Request, Response } from "express";
import { z } from "zod";
import { config } from "../config";
import { ZodPipe } from "../common/zod.pipe";
import { AuthService, SESSION_COOKIE, SESSION_TTL_MS } from "./auth.service";
import { type AuthedRequest, type AuthUser, CurrentUser, Public } from "./decorators";

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const password = z.string().min(8).max(200);
const name = z.string().trim().min(1).max(100);

const registerSchema = z.strictObject({ email, password, name });
// Login only checks shape: a too-short password must still get INVALID_CREDENTIALS, not 400.
const loginSchema = z.strictObject({ email, password: z.string().min(1).max(200) });
const renameSchema = z.strictObject({ name });
const passwordSchema = z.strictObject({ currentPassword: z.string().min(1).max(200), newPassword: password });

// Behind the Next /api rewrite req.ip is the web server for every user. Do not turn on trust proxy:
// Next sets X-Forwarded-For only if the client did not (`??=`), so even trust proxy=1 would read a
// client-chosen value. So the real limit keys on the account: email
// for login/register, user id for password change. The "ip" throttler stays as a CPU ceiling.
// Guards run before pipes, so the email is normalised here as well.
const byEmail = (req: unknown) => {
  const email: unknown = (req as Request).body?.email;
  return typeof email === "string" ? email.trim().toLowerCase() : "";
};
const byUser = (req: unknown) => (req as AuthedRequest).user.id; // SessionGuard (global) has already run

const cookieOptions = (): CookieOptions => ({
  httpOnly: true,
  sameSite: "lax",
  secure: config.isProd,
  path: "/",
  domain: config.cookieDomain,
});

@Controller("auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { getTracker: byEmail } })
  @Post("register")
  async register(
    @Body(new ZodPipe(registerSchema)) body: z.infer<typeof registerSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { user, orgId, token } = await this.auth.register(body);
    res.cookie(SESSION_COOKIE, token, { ...cookieOptions(), maxAge: SESSION_TTL_MS });
    return { user, orgId };
  }

  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { getTracker: byEmail } })
  @Post("login")
  @HttpCode(200)
  async login(@Body(new ZodPipe(loginSchema)) body: z.infer<typeof loginSchema>, @Res({ passthrough: true }) res: Response) {
    const { user, token } = await this.auth.login(body);
    res.cookie(SESSION_COOKIE, token, { ...cookieOptions(), maxAge: SESSION_TTL_MS });
    return { user };
  }

  // Public so a stale or unknown cookie still gets cleared. Only clears a cookie that was sent:
  // SameSite=Lax withholds it on cross-site POSTs, so a foreign page cannot force a logout.
  @Public()
  @Post("logout")
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token: unknown = req.cookies?.[SESSION_COOKIE];
    if (token === undefined) return;
    await this.auth.logout(token);
    res.clearCookie(SESSION_COOKIE, cookieOptions());
  }

  @Get("me")
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id);
  }

  @Patch("me")
  rename(@CurrentUser() user: AuthUser, @Body(new ZodPipe(renameSchema)) body: z.infer<typeof renameSchema>) {
    return this.auth.rename(user.id, body.name);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { getTracker: byUser } })
  @SkipThrottle({ ip: true })
  @Post("me/password")
  @HttpCode(204)
  async changePassword(@Req() req: AuthedRequest, @Body(new ZodPipe(passwordSchema)) body: z.infer<typeof passwordSchema>) {
    await this.auth.changePassword(req.user.id, req.sessionId, body);
  }
}
