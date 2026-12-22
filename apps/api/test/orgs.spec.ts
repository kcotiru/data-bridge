import type request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Prisma, Role } from "../src/generated/prisma/client";
import { createTestApp } from "./helpers/app";
import { addMember, registerUser } from "./helpers/auth";
import { resetDb } from "./helpers/db";

describe("orgs", () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(() => resetDb(t.prisma));
  afterAll(() => t.close());

  // An org owned by a fresh user, plus one extra user per requested role.
  async function orgWith(...roles: Role[]) {
    const owner = await registerUser(t.app, { name: "Owner" });
    const others = [];
    for (const role of roles) {
      const u = await registerUser(t.app);
      await addMember(t.prisma, owner.orgId, u.user.id, role);
      others.push(u);
    }
    return { owner, orgId: owner.orgId, others };
  }

  it("non-member GET /orgs/:orgId is 404", async () => {
    const { orgId } = await orgWith();
    const stranger = await registerUser(t.app);
    const res = await stranger.agent.get(`/api/orgs/${orgId}`).expect(404);
    expect(res.body).toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
    await stranger.agent.get(`/api/orgs/${orgId}/members`).expect(404);
    await stranger.agent.get("/api/orgs/not-a-real-id").expect(404);
  });

  it("unauthenticated GET /orgs/:orgId is 401", async () => {
    const { orgId, owner } = await orgWith();
    await owner.agent.post("/api/auth/logout").expect(204);
    await owner.agent.get(`/api/orgs/${orgId}`).expect(401);
  });

  it("GET /orgs/:orgId returns the org and role and sets lastOrgId", async () => {
    const { orgId, others } = await orgWith("ADMIN");
    const admin = others[0];
    expect((await admin.agent.get("/api/auth/me").expect(200)).body.lastOrgId).toBe(admin.orgId);
    const res = await admin.agent.get(`/api/orgs/${orgId}`).expect(200);
    expect(res.body).toEqual({ id: orgId, name: "Owner's workspace", role: "ADMIN" });
    expect((await admin.agent.get("/api/auth/me").expect(200)).body.lastOrgId).toBe(orgId);
  });

  it("ADMIN cannot rename org (403); OWNER can", async () => {
    const { orgId, owner, others } = await orgWith("ADMIN");
    const denied = await others[0].agent.patch(`/api/orgs/${orgId}`).send({ name: "Hijack" }).expect(403);
    expect(denied.body.code).toBe("FORBIDDEN");
    const ok = await owner.agent.patch(`/api/orgs/${orgId}`).send({ name: " Acme " }).expect(200);
    expect(ok.body).toEqual({ id: orgId, name: "Acme", role: "OWNER" });
    await owner.agent.patch(`/api/orgs/${orgId}`).send({ name: "" }).expect(400);
    await owner.agent.patch(`/api/orgs/${orgId}`).send({ name: "A", extra: 1 }).expect(400);
  });

  it("GET /orgs/:orgId/members lists members", async () => {
    const { orgId, owner, others } = await orgWith("MEMBER");
    const res = await others[0].agent.get(`/api/orgs/${orgId}/members`).expect(200);
    expect(res.body).toHaveLength(2);
    expect(res.body[0]).toMatchObject({ userId: owner.user.id, name: "Owner", email: owner.user.email, role: "OWNER" });
    expect(res.body[1]).toMatchObject({ userId: others[0].user.id, role: "MEMBER" });
    expect(typeof res.body[0].joinedAt).toBe("string");
  });

  it("GET /orgs/:orgId/members returns the first 200 by join date", async () => {
    const { orgId, owner } = await orgWith();
    const users = Array.from({ length: 200 }, (_, i) => ({ id: crypto.randomUUID(), email: `cap${i}@example.com`, name: `Cap ${i}`, passwordHash: "x" }));
    await t.prisma.user.createMany({ data: users });
    await t.prisma.membership.createMany({ data: users.map((u) => ({ userId: u.id, orgId, role: "MEMBER" as const })) });
    const res = await owner.agent.get(`/api/orgs/${orgId}/members`).expect(200);
    expect(res.body).toHaveLength(200);
    expect(res.body[0]).toMatchObject({ userId: owner.user.id });
  });

  it("ADMIN cannot change an OWNER's role or remove an OWNER (403)", async () => {
    const { orgId, owner, others } = await orgWith("ADMIN");
    const admin = others[0];
    const patch = await admin.agent.patch(`/api/orgs/${orgId}/members/${owner.user.id}`).send({ role: "MEMBER" }).expect(403);
    expect(patch.body.code).toBe("FORBIDDEN");
    await admin.agent.delete(`/api/orgs/${orgId}/members/${owner.user.id}`).expect(403);
  });

  it("ADMIN can change and remove MEMBERs and ADMINs", async () => {
    const { orgId, others } = await orgWith("ADMIN", "MEMBER", "ADMIN");
    const [admin, member, admin2] = others;
    const res = await admin.agent.patch(`/api/orgs/${orgId}/members/${member.user.id}`).send({ role: "ADMIN" }).expect(200);
    expect(res.body).toMatchObject({ userId: member.user.id, role: "ADMIN" });
    await admin.agent.delete(`/api/orgs/${orgId}/members/${admin2.user.id}`).expect(204);
    await admin2.agent.get(`/api/orgs/${orgId}`).expect(404);
  });

  it("ADMIN cannot promote anyone to OWNER (403)", async () => {
    const { orgId, others } = await orgWith("ADMIN", "MEMBER");
    const [admin, member] = others;
    await admin.agent.patch(`/api/orgs/${orgId}/members/${member.user.id}`).send({ role: "OWNER" }).expect(403);
    await admin.agent.patch(`/api/orgs/${orgId}/members/${admin.user.id}`).send({ role: "OWNER" }).expect(403);
  });

  it("last OWNER cannot leave or be demoted (409 LAST_OWNER); with two OWNERs one can leave", async () => {
    const { orgId, owner } = await orgWith();
    const leave = await owner.agent.delete(`/api/orgs/${orgId}/members/${owner.user.id}`).expect(409);
    expect(leave.body.code).toBe("LAST_OWNER");
    const demote = await owner.agent.patch(`/api/orgs/${orgId}/members/${owner.user.id}`).send({ role: "ADMIN" }).expect(409);
    expect(demote.body.code).toBe("LAST_OWNER");

    const second = await registerUser(t.app);
    await addMember(t.prisma, orgId, second.user.id, "OWNER");
    await owner.agent.delete(`/api/orgs/${orgId}/members/${owner.user.id}`).expect(204);
    await owner.agent.get(`/api/orgs/${orgId}`).expect(404);
    await second.agent.delete(`/api/orgs/${orgId}/members/${second.user.id}`).expect(409);
  });

  it("MEMBER can leave; MEMBER cannot remove another member (403)", async () => {
    const { orgId, owner, others } = await orgWith("MEMBER", "MEMBER");
    const [m1, m2] = others;
    await m1.agent.delete(`/api/orgs/${orgId}/members/${m2.user.id}`).expect(403);
    await m1.agent.delete(`/api/orgs/${orgId}/members/${owner.user.id}`).expect(403);
    await m1.agent.patch(`/api/orgs/${orgId}/members/${m2.user.id}`).send({ role: "ADMIN" }).expect(403);
    await m1.agent.get(`/api/orgs/${orgId}`).expect(200); // lastOrgId now points here
    await m1.agent.delete(`/api/orgs/${orgId}/members/${m1.user.id}`).expect(204);
    await m1.agent.get(`/api/orgs/${orgId}`).expect(404);
    expect((await m1.agent.get("/api/auth/me").expect(200)).body.lastOrgId).toBeNull();
  });

  describe("actor role is re-read under the org lock", () => {
    // A side transaction holds the org row lock while ADMIN's DELETE of a MEMBER is in flight (past the
    // guard, blocked on the lock), then changes ADMIN's own membership and commits.
    async function raceAdminDelete(change: (tx: Prisma.TransactionClient, orgId: string, adminId: string) => Promise<unknown>) {
      const { orgId, others } = await orgWith("ADMIN", "MEMBER");
      const [admin, member] = others;
      let pending!: Promise<request.Response>;
      await t.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "Organization" WHERE id = ${orgId} FOR UPDATE`;
        pending = admin.agent.delete(`/api/orgs/${orgId}/members/${member.user.id}`).then((r) => r);
        for (let i = 0; ; i++) {
          const [{ n }] = await t.prisma.$queryRaw<{ n: number }[]>`
            SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`;
          if (n > 0) break;
          if (i > 200) throw new Error("DELETE never blocked on the org lock");
          await new Promise((r) => setTimeout(r, 10));
        }
        await change(tx, orgId, admin.user.id);
      });
      return { res: await pending, memberId: member.user.id, orgId };
    }

    it("ADMIN demoted mid-request gets 403", async () => {
      const { res, memberId, orgId } = await raceAdminDelete((tx, orgId, adminId) =>
        tx.membership.update({ where: { userId_orgId: { userId: adminId, orgId } }, data: { role: "MEMBER" } }),
      );
      expect(res.status).toBe(403);
      expect(await t.prisma.membership.count({ where: { orgId, userId: memberId } })).toBe(1);
    });

    it("ADMIN removed mid-request gets 404", async () => {
      const { res, memberId, orgId } = await raceAdminDelete((tx, orgId, adminId) =>
        tx.membership.delete({ where: { userId_orgId: { userId: adminId, orgId } } }),
      );
      expect(res.status).toBe(404);
      expect(await t.prisma.membership.count({ where: { orgId, userId: memberId } })).toBe(1);
    });
  });

  it("unknown target member is 404; invalid role is 400", async () => {
    const { orgId, owner } = await orgWith();
    const stranger = await registerUser(t.app);
    await owner.agent.delete(`/api/orgs/${orgId}/members/${stranger.user.id}`).expect(404);
    await owner.agent.patch(`/api/orgs/${orgId}/members/${stranger.user.id}`).send({ role: "MEMBER" }).expect(404);
    await owner.agent.patch(`/api/orgs/${orgId}/members/${owner.user.id}`).send({ role: "GOD" }).expect(400);
  });
});
