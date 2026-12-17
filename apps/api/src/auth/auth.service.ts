import { createHash, randomBytes } from "node:crypto";
import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from "@nestjs/common";
import * as argon2 from "argon2";
import { Prisma } from "../generated/prisma/client";
import { PrismaService } from "../prisma.service";
import type { AuthUser } from "./decorators";

export const SESSION_COOKIE = "db_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
export const newSessionToken = () => randomBytes(32).toString("base64url");

const userSelect = { id: true, email: true, name: true } as const;
// Hashed once at startup with the same defaults as real passwords, for login's unknown-email path.
const dummyHash = argon2.hash(randomBytes(16).toString("hex"));
const invalidCredentials = () => ({ code: "INVALID_CREDENTIALS", message: "Invalid email or password" });

// Emails arrive already trimmed and lowercased by the request schemas (auth.controller.ts).
@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

  async register(input: { email: string; password: string; name: string }) {
    const passwordHash = await argon2.hash(input.password);
    const token = newSessionToken();
    try {
      const { user, orgId } = await this.prisma.$transaction(async (tx) => {
        const org = await tx.organization.create({ data: { name: `${input.name}'s workspace` } });
        const user = await tx.user.create({
          data: {
            email: input.email,
            name: input.name,
            passwordHash,
            lastOrgId: org.id,
            memberships: { create: { orgId: org.id, role: "OWNER" } },
            sessions: { create: { tokenHash: hashToken(token), expiresAt: new Date(Date.now() + SESSION_TTL_MS) } },
          },
          select: userSelect,
        });
        return { user, orgId: org.id };
      });
      return { user, orgId, token };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        throw new ConflictException({ code: "EMAIL_TAKEN", message: "An account with this email already exists" });
      }
      throw e;
    }
  }

  async login(input: { email: string; password: string }) {
    const found = await this.prisma.user.findUnique({ where: { email: input.email } });
    // An unknown email still pays for one argon2 verify, so response time does not reveal which emails exist.
    const ok = await argon2.verify(found?.passwordHash ?? (await dummyHash), input.password);
    if (!found || !ok) throw new UnauthorizedException(invalidCredentials());
    await this.prisma.session.deleteMany({ where: { userId: found.id, expiresAt: { lt: new Date() } } });
    const token = await this.createSession(found.id);
    return { user: { id: found.id, email: found.email, name: found.name }, token };
  }

  async logout(token: unknown) {
    if (typeof token !== "string" || token.length === 0 || token.length > 128) return;
    await this.prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });
  }

  async me(userId: string) {
    const u = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        ...userSelect,
        lastOrgId: true,
        memberships: { select: { orgId: true, role: true, org: { select: { name: true } } }, orderBy: { createdAt: "asc" } },
      },
    });
    return {
      user: { id: u.id, email: u.email, name: u.name },
      memberships: u.memberships.map((m) => ({ orgId: m.orgId, orgName: m.org.name, role: m.role })),
      lastOrgId: u.lastOrgId,
    };
  }

  async rename(userId: string, name: string): Promise<{ user: AuthUser }> {
    return { user: await this.prisma.user.update({ where: { id: userId }, data: { name }, select: userSelect }) };
  }

  async changePassword(userId: string, sessionId: string, input: { currentPassword: string; newPassword: string }) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await argon2.verify(u.passwordHash, input.currentPassword))) {
      throw new BadRequestException(invalidCredentials());
    }
    const passwordHash = await argon2.hash(input.newPassword);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { passwordHash } }),
      this.prisma.session.deleteMany({ where: { userId, id: { not: sessionId } } }),
    ]);
  }

  private async createSession(userId: string) {
    const token = newSessionToken();
    await this.prisma.session.create({
      data: { userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + SESSION_TTL_MS) },
    });
    return token;
  }
}
