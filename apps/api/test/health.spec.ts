import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp } from "./helpers/app";
import { resetDb } from "./helpers/db";

describe("GET /api/health", () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  it("returns ok when the database answers", async () => {
    await request(t.app.getHttpServer()).get("/api/health").expect(200, { status: "ok" });
  });

  it("is not served without the api prefix", async () => {
    await request(t.app.getHttpServer()).get("/health").expect(404);
  });

  it("resetDb empties tables but keeps the migration history", async () => {
    await t.prisma.$executeRaw`INSERT INTO "Organization" (id, name) VALUES (gen_random_uuid(), 'Acme')`;
    await resetDb(t.prisma);
    const [orgs] = await t.prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "Organization"`;
    const [migs] = await t.prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "_prisma_migrations"`;
    expect(orgs.n).toBe(0n);
    expect(migs.n).toBeGreaterThan(0n);
  });
});
