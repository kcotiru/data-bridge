import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { config } from "../src/config";
import { createTestApp } from "./helpers/app";
import { registerUser } from "./helpers/auth";
import { resetDb } from "./helpers/db";

describe("auth", () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  const http = () => request(t.app.getHttpServer());

  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(() => resetDb(t.prisma));
  afterAll(() => t.close());

  it("register creates user, own org and OWNER membership", async () => {
    const { agent, user, orgId } = await registerUser(t.app, { name: "Ada", email: " Ada@Example.com " });
    expect(user.email).toBe("ada@example.com");
    const me = await agent.get("/api/auth/me").expect(200);
    expect(me.body.user).toEqual(user);
    expect(me.body.lastOrgId).toBe(orgId);
    expect(me.body.memberships).toEqual([{ orgId, orgName: "Ada's workspace", role: "OWNER" }]);
  });

  it("register with existing email (different case) is 409 EMAIL_TAKEN", async () => {
    await registerUser(t.app, { email: "bob@example.com" });
    const res = await http()
      .post("/api/auth/register")
      .send({ email: "BOB@example.com", password: "password123", name: "Bob" })
      .expect(409);
    expect(res.body).toMatchObject({ statusCode: 409, code: "EMAIL_TAKEN" });
  });

  it("register rejects invalid input and unknown fields with 400 VALIDATION_FAILED", async () => {
    const short = await http()
      .post("/api/auth/register")
      .send({ email: "c@example.com", password: "short", name: "C" })
      .expect(400);
    expect(short.body.code).toBe("VALIDATION_FAILED");
    expect(short.body.details).toEqual({ issues: [{ path: "password", message: expect.any(String), code: "too_small" }] });
    const extra = await http()
      .post("/api/auth/register")
      .send({ email: "c@example.com", password: "password123", name: "C", isAdmin: true })
      .expect(400);
    expect(extra.body.code).toBe("VALIDATION_FAILED");
  });

  it("login with wrong password and with unknown email both return 401 with identical body", async () => {
    await registerUser(t.app, { email: "carol@example.com", password: "password123" });
    const wrong = await http().post("/api/auth/login").send({ email: "carol@example.com", password: "nope-nope" }).expect(401);
    const unknown = await http().post("/api/auth/login").send({ email: "nobody@example.com", password: "nope-nope" }).expect(401);
    expect(wrong.body).toEqual(unknown.body);
    expect(wrong.body.code).toBe("INVALID_CREDENTIALS");
    const ok = await http().post("/api/auth/login").send({ email: " CAROL@example.com", password: "password123" }).expect(200);
    expect(ok.body.user.email).toBe("carol@example.com");
  });

  it("logout deletes the session; /auth/me afterwards is 401", async () => {
    const { agent, user } = await registerUser(t.app);
    await agent.post("/api/auth/logout").expect(204);
    expect(await t.prisma.session.count({ where: { userId: user.id } })).toBe(0);
    const res = await agent.get("/api/auth/me").expect(401);
    expect(res.body).toMatchObject({ statusCode: 401, code: "UNAUTHENTICATED" });
  });

  it("expired session is 401", async () => {
    const { agent, user } = await registerUser(t.app);
    await t.prisma.session.updateMany({ where: { userId: user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await agent.get("/api/auth/me").expect(401);
    expect(res.body.code).toBe("UNAUTHENTICATED");
  });

  it("request without a cookie is 401", async () => {
    await http().get("/api/auth/me").expect(401);
  });

  it("cookie has HttpOnly and SameSite=Lax", async () => {
    const res = await http()
      .post("/api/auth/register")
      .send({ email: "dan@example.com", password: "password123", name: "Dan" })
      .expect(201);
    const cookie = ([] as string[]).concat(res.headers["set-cookie"] ?? []).find((c) => c.startsWith("db_session="));
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).not.toMatch(/Secure/);
  });

  it("text/plain POST to /auth/login is 415", async () => {
    const res = await http()
      .post("/api/auth/login")
      .set("Content-Type", "text/plain")
      .send(JSON.stringify({ email: "a@example.com", password: "password123" }))
      .expect(415);
    expect(res.body).toMatchObject({ statusCode: 415, code: "UNSUPPORTED_MEDIA_TYPE" });
    await http()
      .post("/api/auth/login")
      .set("Content-Type", "application/x-www-form-urlencoded")
      .send("email=a@example.com&password=password123")
      .expect(415);
  });

  it("PATCH /auth/me renames the user", async () => {
    const { agent } = await registerUser(t.app);
    const res = await agent.patch("/api/auth/me").send({ name: " Grace " }).expect(200);
    expect(res.body.user.name).toBe("Grace");
  });

  it("password change invalidates other sessions", async () => {
    const { agent: a } = await registerUser(t.app, { email: "eve@example.com", password: "password123" });
    const b = request.agent(t.app.getHttpServer());
    await b.post("/api/auth/login").send({ email: "eve@example.com", password: "password123" }).expect(200);

    const wrong = await a
      .post("/api/auth/me/password")
      .send({ currentPassword: "wrong-pass", newPassword: "newpassword1" })
      .expect(400);
    expect(wrong.body.code).toBe("INVALID_CREDENTIALS");

    await a.post("/api/auth/me/password").send({ currentPassword: "password123", newPassword: "newpassword1" }).expect(204);
    await a.get("/api/auth/me").expect(200);
    await b.get("/api/auth/me").expect(401);
    await http().post("/api/auth/login").send({ email: "eve@example.com", password: "newpassword1" }).expect(200);
  });

  it("logout with an unknown cookie is 204 and clears the cookie", async () => {
    const res = await http().post("/api/auth/logout").set("Cookie", "db_session=bogus").expect(204);
    const cookie = ([] as string[]).concat(res.headers["set-cookie"] ?? []).find((c) => c.startsWith("db_session="));
    expect(cookie).toMatch(/^db_session=;/);
    expect(cookie).toMatch(/Expires=Thu, 01 Jan 1970/);
  });

  it("logout without a cookie is 204 and sets no cookie", async () => {
    const res = await http().post("/api/auth/logout").expect(204);
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("cookie is Secure in production", async () => {
    config.isProd = true;
    try {
      const res = await http()
        .post("/api/auth/register")
        .send({ email: "pat@example.com", password: "password123", name: "Pat" })
        .expect(201);
      const cookie = ([] as string[]).concat(res.headers["set-cookie"] ?? []).find((c) => c.startsWith("db_session="));
      expect(cookie).toMatch(/; Secure/);
    } finally {
      config.isProd = false;
    }
  });

  it("cookie gets the COOKIE_DOMAIN on set and clear", async () => {
    config.cookieDomain = "example.test";
    try {
      const reg = await http()
        .post("/api/auth/register")
        .send({ email: "dom@example.com", password: "password123", name: "Dom" })
        .expect(201);
      const set = ([] as string[]).concat(reg.headers["set-cookie"] ?? []).find((c) => c.startsWith("db_session="));
      expect(set).toMatch(/; Domain=example\.test/);
      const out = await http().post("/api/auth/logout").set("Cookie", set!.split(";")[0]).expect(204);
      const cleared = ([] as string[]).concat(out.headers["set-cookie"] ?? []).find((c) => c.startsWith("db_session="));
      expect(cleared).toMatch(/; Domain=example\.test/);
    } finally {
      config.cookieDomain = undefined;
    }
  });

  // Only the upload route accepts same-site (from WEB_ORIGIN); every other route still wants same-origin.
  it.each(["same-site", "cross-site"])("a %s POST to a body-less route is 403 and does nothing", async (site) => {
    const { agent, user } = await registerUser(t.app);
    const res = await agent.post("/api/auth/logout").set("Sec-Fetch-Site", site).set("Origin", config.webOrigin).expect(403);
    expect(res.body.code).toBe("FORBIDDEN_ORIGIN");
    expect(await t.prisma.session.count({ where: { userId: user.id } })).toBe(1);
    await agent.post("/api/auth/logout").set("Sec-Fetch-Site", "same-origin").expect(204);
  });

  it("login purges the user's expired sessions only", async () => {
    const { user } = await registerUser(t.app, { email: "old@example.com", password: "password123" });
    const { user: other } = await registerUser(t.app);
    const past = new Date(Date.now() - 1000);
    await t.prisma.session.createMany({
      data: [
        { userId: user.id, tokenHash: "expired-1", expiresAt: past },
        { userId: other.id, tokenHash: "expired-2", expiresAt: past },
      ],
    });
    await http().post("/api/auth/login").send({ email: "old@example.com", password: "password123" }).expect(200);
    expect(await t.prisma.session.count({ where: { userId: user.id } })).toBe(2); // register + login
    expect(await t.prisma.session.count({ where: { userId: user.id, expiresAt: { lt: new Date() } } })).toBe(0);
    expect(await t.prisma.session.count({ where: { userId: other.id } })).toBe(2);
  });

  describe("throttling", () => {
    // Each case gets a fresh app (fresh in-memory throttle storage) with the real limits.
    async function withLimits(limits: { perKey: number; perIp: number }, fn: (http: () => request.Agent) => Promise<void>) {
      const saved = { perKey: config.authRateLimit, perIp: config.authIpRateLimit };
      config.authRateLimit = limits.perKey;
      config.authIpRateLimit = limits.perIp;
      const fresh = await createTestApp();
      try {
        await fn(() => request.agent(fresh.app.getHttpServer()));
      } finally {
        config.authRateLimit = saved.perKey;
        config.authIpRateLimit = saved.perIp;
        await fresh.close();
      }
    }

    it("login allows 10 per minute per email; the 11th is 429, another email still passes", () =>
      withLimits({ perKey: 10, perIp: 10_000 }, async (agent) => {
        const body = { email: "Nobody@Example.com ", password: "password123" };
        for (let i = 0; i < 10; i++) await agent().post("/api/auth/login").send(body).expect(401);
        const res = await agent().post("/api/auth/login").send({ ...body, email: " nobody@example.com" }).expect(429);
        expect(res.body).toMatchObject({ statusCode: 429, code: "TOO_MANY_REQUESTS" });
        await agent().post("/api/auth/login").send({ email: "other@example.com", password: "password123" }).expect(401);
      }));

    it("register is throttled per email", () =>
      withLimits({ perKey: 1, perIp: 10_000 }, async (agent) => {
        const body = { email: "reg@example.com", password: "password123", name: "R" };
        await agent().post("/api/auth/register").send(body).expect(201);
        await agent().post("/api/auth/register").send(body).expect(429);
      }));

    it("login and register share one per-IP ceiling", () =>
      withLimits({ perKey: 10_000, perIp: 3 }, async (agent) => {
        for (let i = 0; i < 3; i++) {
          await agent().post("/api/auth/login").send({ email: `ip${i}@example.com`, password: "password123" }).expect(401);
        }
        await agent()
          .post("/api/auth/register")
          .send({ email: "ip9@example.com", password: "password123", name: "I" })
          .expect(429);
      }));

    it("password change allows 10 per minute per user; the 11th is 429", () =>
      withLimits({ perKey: 10, perIp: 10_000 }, async (agent) => {
        const a = agent();
        await a.post("/api/auth/register").send({ email: "pw@example.com", password: "password123", name: "P" }).expect(201);
        const body = { currentPassword: "wrong-pass", newPassword: "newpassword1" };
        for (let i = 0; i < 10; i++) await a.post("/api/auth/me/password").send(body).expect(400);
        await a.post("/api/auth/me/password").send(body).expect(429);
      }));
  });
});
