import { randomUUID } from "node:crypto";
import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import type { AuthUser } from "../../src/auth/decorators";
import type { Role } from "../../src/generated/prisma/client";
import type { PrismaService } from "../../src/prisma.service";

export type TestAgent = ReturnType<typeof request.agent>;

// Registers a fresh user and returns a Supertest agent that carries the session cookie.
export async function registerUser(
  app: INestApplication,
  overrides: Partial<{ email: string; password: string; name: string }> = {},
): Promise<{ agent: TestAgent; user: AuthUser; orgId: string }> {
  const agent = request.agent(app.getHttpServer());
  const res = await agent
    .post("/api/auth/register")
    .send({ email: `user-${randomUUID()}@example.com`, password: "password123", name: "Test User", ...overrides })
    .expect(201);
  return { agent, user: res.body.user, orgId: res.body.orgId };
}

export async function addMember(prisma: PrismaService, orgId: string, userId: string, role: Role) {
  await prisma.membership.create({ data: { orgId, userId, role } });
}
