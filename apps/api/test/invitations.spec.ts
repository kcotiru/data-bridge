import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashToken } from "../src/auth/auth.service";
import { config } from "../src/config";
import type { Role } from "../src/generated/prisma/client";
import { createTestApp } from "./helpers/app";
import { addMember, registerUser, type TestAgent } from "./helpers/auth";
import { resetDb } from "./helpers/db";

describe("invitations", () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(() => resetDb(t.prisma));
  afterEach(() => {
    config.inviteTtlDays = 7;
  });
  afterAll(() => t.close());

  const tokenOf = (url: string) => url.replace("/invite/", "");

  async function orgWith(role?: Role) {
    const owner = await registerUser(t.app, { name: "Owner" });
    const other = role ? await registerUser(t.app) : undefined;
    if (other && role) await addMember(t.prisma, owner.orgId, other.user.id, role);
    return { owner, orgId: owner.orgId, other };
  }

  function invite(agent: TestAgent, orgId: string, email: string, role: Role = "MEMBER") {
    return agent.post(`/api/orgs/${orgId}/invitations`).send({ email, role });
  }

  const expire = (email: string) =>
    t.prisma.invitation.updateMany({ where: { email }, data: { expiresAt: new Date(Date.now() - 1000) } });

  it("ADMIN cannot invite OWNER", async () => {
    const { orgId, other } = await orgWith("ADMIN");
    const res = await invite(other!.agent, orgId, "x@example.com", "OWNER");
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("FORBIDDEN");
    expect(await t.prisma.invitation.count()).toBe(0);
  });

  it("OWNER can invite OWNER", async () => {
    const { orgId, owner } = await orgWith();
    const res = await invite(owner.agent, orgId, " New@Example.com ", "OWNER").expect(201);
    expect(res.body.url).toMatch(/^\/invite\/[A-Za-z0-9_-]{43}$/);
    expect(res.body.invitation).toMatchObject({ email: "new@example.com", role: "OWNER", status: "PENDING" });
    expect(res.body.invitation.tokenHash).toBeUndefined();
  });

  it("ADMIN can invite MEMBER", async () => {
    const { orgId, other } = await orgWith("ADMIN");
    await invite(other!.agent, orgId, "m@example.com", "MEMBER").expect(201);
  });

  it("MEMBER cannot invite (403)", async () => {
    const { orgId, other } = await orgWith("MEMBER");
    await invite(other!.agent, orgId, "x@example.com").expect(403);
    await other!.agent.get(`/api/orgs/${orgId}/invitations`).expect(403);
  });

  it("GET /orgs/:orgId/invitations returns at most 200 pending invitations", async () => {
    const { orgId, owner } = await orgWith();
    const expiresAt = new Date(Date.now() + 86_400_000);
    await t.prisma.invitation.createMany({
      data: Array.from({ length: 201 }, (_, i) => ({ orgId, email: `cap${i}@example.com`, role: "MEMBER" as const, tokenHash: `cap${i}`, invitedById: owner.user.id, expiresAt })),
    });
    const res = await owner.agent.get(`/api/orgs/${orgId}/invitations`).expect(200);
    expect(res.body).toHaveLength(200);
  });

  it("non-member gets 404 and invalid body gets 400", async () => {
    const { orgId, owner } = await orgWith();
    const stranger = await registerUser(t.app);
    await invite(stranger.agent, orgId, "x@example.com").expect(404);
    await invite(owner.agent, orgId, "not-an-email").expect(400);
    await owner.agent.post(`/api/orgs/${orgId}/invitations`).send({ email: "a@example.com", role: "GOD" }).expect(400);
    await owner.agent
      .post(`/api/orgs/${orgId}/invitations`)
      .send({ email: "a@example.com", role: "MEMBER", extra: 1 })
      .expect(400);
  });

  it("duplicate pending invite is 409 INVITE_EXISTS", async () => {
    const { orgId, owner } = await orgWith();
    await invite(owner.agent, orgId, "dup@example.com").expect(201);
    const res = await invite(owner.agent, orgId, "DUP@example.com").expect(409);
    expect(res.body.code).toBe("INVITE_EXISTS");
  });

  it("inviting an existing member is 409 ALREADY_MEMBER", async () => {
    const { orgId, owner, other } = await orgWith("MEMBER");
    const res = await invite(owner.agent, orgId, other!.user.email.toUpperCase()).expect(409);
    expect(res.body.code).toBe("ALREADY_MEMBER");
  });

  it("expired pending invite is replaced by a new one", async () => {
    const { orgId, owner } = await orgWith();
    const first = await invite(owner.agent, orgId, "e@example.com").expect(201);
    await expire("e@example.com");
    const second = await invite(owner.agent, orgId, "e@example.com").expect(201);
    expect(second.body.invitation.id).not.toBe(first.body.invitation.id);
    const old = await t.prisma.invitation.findUniqueOrThrow({ where: { id: first.body.invitation.id } });
    expect(old.status).toBe("REVOKED");
  });

  it("GET lists pending invites with computed EXPIRED status", async () => {
    const { orgId, owner } = await orgWith();
    await invite(owner.agent, orgId, "a@example.com").expect(201);
    await invite(owner.agent, orgId, "b@example.com").expect(201);
    const revoked = await invite(owner.agent, orgId, "c@example.com").expect(201);
    await owner.agent.delete(`/api/orgs/${orgId}/invitations/${revoked.body.invitation.id}`).expect(204);
    await expire("b@example.com");
    const res = await owner.agent.get(`/api/orgs/${orgId}/invitations`).expect(200);
    expect(res.body.map((i: { email: string; status: string }) => [i.email, i.status])).toEqual([
      ["a@example.com", "PENDING"],
      ["b@example.com", "EXPIRED"],
    ]);
    expect(res.body[0].invitedBy).toEqual({ id: owner.user.id, name: "Owner" });
  });

  it("DELETE of another org's invite is 404", async () => {
    const a = await orgWith();
    const b = await orgWith();
    const inv = await invite(a.owner.agent, a.orgId, "x@example.com").expect(201);
    await b.owner.agent.delete(`/api/orgs/${b.orgId}/invitations/${inv.body.invitation.id}`).expect(404);
    await b.owner.agent.delete(`/api/orgs/${a.orgId}/invitations/${inv.body.invitation.id}`).expect(404);
    expect((await t.prisma.invitation.findUniqueOrThrow({ where: { id: inv.body.invitation.id } })).status).toBe("PENDING");
  });

  it("public GET shows orgName and role without auth", async () => {
    const { orgId, owner } = await orgWith();
    const inv = await invite(owner.agent, orgId, "p@example.com", "ADMIN").expect(201);
    const res = await request(t.app.getHttpServer()).get(`/api/invitations/${tokenOf(inv.body.url)}`).expect(200);
    expect(res.body).toEqual({ orgName: "Owner's workspace", role: "ADMIN", email: "p@example.com", status: "PENDING" });
    await expire("p@example.com");
    const expired = await request(t.app.getHttpServer()).get(`/api/invitations/${tokenOf(inv.body.url)}`).expect(200);
    expect(expired.body).toEqual({ status: "EXPIRED" });
    await request(t.app.getHttpServer()).get("/api/invitations/unknown-token").expect(404);
    await request(t.app.getHttpServer()).get(`/api/invitations/${"a".repeat(43)}`).expect(404);
  });

  it("accept with different email is 403 EMAIL_MISMATCH", async () => {
    const { orgId, owner } = await orgWith();
    const inv = await invite(owner.agent, orgId, "right@example.com").expect(201);
    const wrong = await registerUser(t.app, { email: "wrong@example.com" });
    const res = await wrong.agent.post(`/api/invitations/${tokenOf(inv.body.url)}/accept`).expect(403);
    expect(res.body.code).toBe("EMAIL_MISMATCH");
  });

  async function withInviteLimit(limit: number, fn: () => Promise<void>) {
    const saved = config.inviteRateLimit;
    config.inviteRateLimit = limit;
    try {
      await fn();
    } finally {
      config.inviteRateLimit = saved;
    }
  }

  it("invite create is rate limited per user", async () => {
    const { orgId, owner } = await orgWith();
    await withInviteLimit(2, async () => {
      for (let i = 0; i < 2; i++) await invite(owner.agent, orgId, `rl${i}@example.com`).expect(201);
      await invite(owner.agent, orgId, "rl9@example.com").expect(429);
    });
  });

  it("invite accept is rate limited per user", async () => {
    const joiner = await registerUser(t.app);
    await withInviteLimit(2, async () => {
      for (let i = 0; i < 2; i++) await joiner.agent.post(`/api/invitations/${"a".repeat(43)}/accept`).expect(404);
      await joiner.agent.post(`/api/invitations/${"a".repeat(43)}/accept`).expect(429);
    });
  });

  it("accept requires a session", async () => {
    const { orgId, owner } = await orgWith();
    const inv = await invite(owner.agent, orgId, "s@example.com").expect(201);
    await request(t.app.getHttpServer()).post(`/api/invitations/${tokenOf(inv.body.url)}/accept`).expect(401);
  });

  it("accept creates membership with invited role", async () => {
    const { orgId, owner } = await orgWith();
    const inv = await invite(owner.agent, orgId, "join@example.com", "ADMIN").expect(201);
    const joiner = await registerUser(t.app, { email: "join@example.com" });
    const res = await joiner.agent.post(`/api/invitations/${tokenOf(inv.body.url)}/accept`).expect(201);
    expect(res.body).toEqual({ orgId });
    const m = await t.prisma.membership.findUniqueOrThrow({ where: { userId_orgId: { userId: joiner.user.id, orgId } } });
    expect(m.role).toBe("ADMIN");
    const row = await t.prisma.invitation.findUniqueOrThrow({ where: { id: inv.body.invitation.id } });
    expect(row).toMatchObject({ status: "ACCEPTED", acceptedById: joiner.user.id });
    expect(row.acceptedAt).toBeInstanceOf(Date);
    expect((await joiner.agent.get("/api/auth/me").expect(200)).body.lastOrgId).toBe(orgId);
  });

  it("second accept of same token is 410", async () => {
    const { orgId, owner } = await orgWith();
    const inv = await invite(owner.agent, orgId, "twice@example.com").expect(201);
    const joiner = await registerUser(t.app, { email: "twice@example.com" });
    await joiner.agent.post(`/api/invitations/${tokenOf(inv.body.url)}/accept`).expect(201);
    const res = await joiner.agent.post(`/api/invitations/${tokenOf(inv.body.url)}/accept`).expect(410);
    expect(res.body.code).toBe("INVITE_UNAVAILABLE");
  });

  it("accept when already a member is 409 ALREADY_MEMBER", async () => {
    const { orgId, owner } = await orgWith();
    const inv = await invite(owner.agent, orgId, "late@example.com").expect(201);
    const joiner = await registerUser(t.app, { email: "late@example.com" });
    await addMember(t.prisma, orgId, joiner.user.id, "MEMBER");
    const res = await joiner.agent.post(`/api/invitations/${tokenOf(inv.body.url)}/accept`).expect(409);
    expect(res.body.code).toBe("ALREADY_MEMBER");
  });

  it("accept after revoke is 410", async () => {
    const { orgId, owner } = await orgWith();
    const inv = await invite(owner.agent, orgId, "rev@example.com").expect(201);
    await owner.agent.delete(`/api/orgs/${orgId}/invitations/${inv.body.invitation.id}`).expect(204);
    const joiner = await registerUser(t.app, { email: "rev@example.com" });
    await joiner.agent.post(`/api/invitations/${tokenOf(inv.body.url)}/accept`).expect(410);
  });

  it("accept after expiry is 410", async () => {
    const { orgId, owner } = await orgWith();
    const inv = await invite(owner.agent, orgId, "old@example.com").expect(201);
    await expire("old@example.com");
    const joiner = await registerUser(t.app, { email: "old@example.com" });
    await joiner.agent.post(`/api/invitations/${tokenOf(inv.body.url)}/accept`).expect(410);
    expect(await t.prisma.membership.count({ where: { orgId, userId: joiner.user.id } })).toBe(0);
  });

  it("token is not stored in plain text", async () => {
    const { orgId, owner } = await orgWith();
    const inv = await invite(owner.agent, orgId, "h@example.com").expect(201);
    const token = tokenOf(inv.body.url);
    const row = await t.prisma.invitation.findUniqueOrThrow({ where: { id: inv.body.invitation.id } });
    expect(row.tokenHash).not.toBe(token);
    expect(row.tokenHash).toBe(hashToken(token));
  });

  it("INVITE_TTL_DAYS controls expiresAt", async () => {
    config.inviteTtlDays = 1;
    const { orgId, owner } = await orgWith();
    const before = Date.now();
    const res = await invite(owner.agent, orgId, "ttl@example.com").expect(201);
    const ms = new Date(res.body.invitation.expiresAt).getTime() - before;
    expect(Math.abs(ms - 24 * 60 * 60 * 1000)).toBeLessThan(60_000);
  });

  it("public GET of a used invite shows only its status", async () => {
    const { orgId, owner } = await orgWith();
    const inv = await invite(owner.agent, orgId, "used@example.com").expect(201);
    await owner.agent.delete(`/api/orgs/${orgId}/invitations/${inv.body.invitation.id}`).expect(204);
    const res = await request(t.app.getHttpServer()).get(`/api/invitations/${tokenOf(inv.body.url)}`).expect(200);
    expect(res.body).toEqual({ status: "REVOKED" });
  });

  it("ADMIN cannot revoke an OWNER invite (403); OWNER can", async () => {
    const { orgId, owner, other } = await orgWith("ADMIN");
    const inv = await invite(owner.agent, orgId, "boss@example.com", "OWNER").expect(201);
    const res = await other!.agent.delete(`/api/orgs/${orgId}/invitations/${inv.body.invitation.id}`).expect(403);
    expect(res.body.code).toBe("FORBIDDEN");
    await owner.agent.delete(`/api/orgs/${orgId}/invitations/${inv.body.invitation.id}`).expect(204);
  });

  it("accept after inviter demoted is 410", async () => {
    const { orgId, owner } = await orgWith();
    const second = await registerUser(t.app);
    await addMember(t.prisma, orgId, second.user.id, "OWNER");
    const inv = await invite(second.agent, orgId, "takeover@example.com", "OWNER").expect(201);
    await owner.agent.patch(`/api/orgs/${orgId}/members/${second.user.id}`).send({ role: "ADMIN" }).expect(200);
    const joiner = await registerUser(t.app, { email: "takeover@example.com" });
    const res = await joiner.agent.post(`/api/invitations/${tokenOf(inv.body.url)}/accept`).expect(410);
    expect(res.body.code).toBe("INVITE_UNAVAILABLE");
    expect(await t.prisma.membership.count({ where: { orgId, userId: joiner.user.id } })).toBe(0);
  });

  it("accept after inviter removed is 410", async () => {
    const { orgId, owner, other } = await orgWith("ADMIN");
    const inv = await invite(other!.agent, orgId, "orphan@example.com").expect(201);
    await owner.agent.delete(`/api/orgs/${orgId}/members/${other!.user.id}`).expect(204);
    const joiner = await registerUser(t.app, { email: "orphan@example.com" });
    await joiner.agent.post(`/api/invitations/${tokenOf(inv.body.url)}/accept`).expect(410);
  });

  it("ADMIN-created ADMIN invite works while the ADMIN remains", async () => {
    const { orgId, other } = await orgWith("ADMIN");
    const inv = await invite(other!.agent, orgId, "peer@example.com", "ADMIN").expect(201);
    const joiner = await registerUser(t.app, { email: "peer@example.com" });
    await joiner.agent.post(`/api/invitations/${tokenOf(inv.body.url)}/accept`).expect(201);
    const m = await t.prisma.membership.findUniqueOrThrow({ where: { userId_orgId: { userId: joiner.user.id, orgId } } });
    expect(m.role).toBe("ADMIN");
  });
});
