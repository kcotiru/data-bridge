import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ImportStatus } from "../src/generated/prisma/client";
import { createTestApp } from "./helpers/app";
import { addMember, registerUser, type TestAgent } from "./helpers/auth";
import { resetDb } from "./helpers/db";

type Owner = { agent: TestAgent; orgId: string; user: { id: string }; datasetId: string };
const fields = [{ key: "name", label: "Name", type: "STRING", required: true, unique: false }];
const DAY_MS = 86_400_000;
const todayUtc = () => new Date(new Date().toISOString().slice(0, 10)).getTime();
/** Midnight UTC `n` days ago plus `sec` seconds. */
const daysAgo = (n: number, sec = 0) => new Date(todayUtc() - n * DAY_MS + sec * 1000);
const zeroDay = { completed: 0, completedWithErrors: 0, failed: 0, cancelled: 0, inProgress: 0 };

describe("GET /api/orgs/:orgId/dashboard", () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  beforeAll(async () => {
    t = await createTestApp();
  });
  beforeEach(() => resetDb(t.prisma));
  afterAll(() => t.close());

  async function owner(): Promise<Owner> {
    const o = await registerUser(t.app);
    const ds = await o.agent.post(`/api/orgs/${o.orgId}/datasets`).send({ name: "People", fields }).expect(201);
    return { ...o, datasetId: ds.body.id as string };
  }

  const seed = (o: Owner, status: ImportStatus, createdAt: Date, processedRows = 0) =>
    t.prisma.import.create({
      data: { orgId: o.orgId, datasetId: o.datasetId, createdById: o.user.id, fileKey: "k", fileName: `${status}.csv`, fileSize: 1, headers: ["a"], rowCount: 1, status, processedRows, createdAt },
    });

  it("returns exact totals, 30 zero-filled UTC days and the last 5, excluding drafts and other orgs", async () => {
    const a = await owner();
    const b = await owner();
    await seed(a, "COMPLETED", daysAgo(0, 2), 10);
    await seed(a, "COMPLETED_WITH_ERRORS", daysAgo(0, 1), 5);
    await seed(a, "PENDING", daysAgo(0)); // today's first instant
    await seed(a, "PROCESSING", daysAgo(1));
    await seed(a, "FAILED", daysAgo(3));
    await seed(a, "CANCELLED", daysAgo(29)); // oldest day in the window
    await seed(a, "COMPLETED", daysAgo(29, -1), 7); // 23:59:59 the day before: totals only
    await seed(a, "DRAFT", daysAgo(0, 3), 100);
    await seed(a, "VALIDATING", daysAgo(0, 3));
    await seed(a, "VALIDATED", daysAgo(0, 3));
    await seed(b, "COMPLETED", daysAgo(0, 3), 1000);

    const res = await a.agent.get(`/api/orgs/${a.orgId}/dashboard`).expect(200);

    expect(res.body.totals).toEqual({ total: 7, completed: 2, completedWithErrors: 1, failed: 1, inProgress: 2, cancelled: 1, recordsProcessed: 22 });

    const expected = Array.from({ length: 30 }, (_, i) => ({ date: daysAgo(29 - i).toISOString().slice(0, 10), ...zeroDay }));
    expected[29] = { ...expected[29], completed: 1, completedWithErrors: 1, inProgress: 1 };
    expected[28] = { ...expected[28], inProgress: 1 };
    expected[26] = { ...expected[26], failed: 1 };
    expected[0] = { ...expected[0], cancelled: 1 };
    expect(res.body.activity).toEqual(expected);

    // Same items, in the same shape, as the first five of import history.
    const history = await a.agent.get(`/api/orgs/${a.orgId}/imports?pageSize=5`).expect(200);
    expect(res.body.recent).toHaveLength(5);
    expect(res.body.recent).toEqual(history.body.items);
    expect(res.body.recent.map((i: { status: string }) => i.status)).toEqual(["COMPLETED", "COMPLETED_WITH_ERRORS", "PENDING", "PROCESSING", "FAILED"]);
  });

  it("an org with no imports gets zeros, 30 empty days and no recent imports", async () => {
    const a = await owner();
    const res = await a.agent.get(`/api/orgs/${a.orgId}/dashboard`).expect(200);
    expect(res.body.totals).toEqual({ total: 0, completed: 0, completedWithErrors: 0, failed: 0, inProgress: 0, cancelled: 0, recordsProcessed: 0 });
    expect(res.body.activity).toHaveLength(30);
    expect(res.body.activity.every((d: object) => Object.values(d).slice(1).every((v) => v === 0))).toBe(true);
    expect(res.body.activity[29].date).toBe(new Date().toISOString().slice(0, 10));
    expect(res.body.recent).toEqual([]);
  });

  it("tz groups by the caller's day: yesterday 20:00 UTC is today in Asia/Tokyo; a bad tz is 400", async () => {
    const a = await owner();
    const at = new Date(todayUtc() - 4 * 3_600_000); // yesterday 20:00 UTC, today 05:00 in Tokyo (UTC+9, no DST)
    await seed(a, "COMPLETED", at);
    const day = (tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(at);
    const completedOn = (activity: { date: string; completed: number }[]) => activity.filter((d) => d.completed > 0).map((d) => d.date);

    const utc = (await a.agent.get(`/api/orgs/${a.orgId}/dashboard`).expect(200)).body;
    const tokyo = (await a.agent.get(`/api/orgs/${a.orgId}/dashboard?tz=Asia%2FTokyo`).expect(200)).body;
    expect(day("UTC")).not.toBe(day("Asia/Tokyo"));
    expect(completedOn(utc.activity)).toEqual([day("UTC")]);
    expect(completedOn(tokyo.activity)).toEqual([day("Asia/Tokyo")]);
    expect(tokyo.activity[29].date).toBe(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date()));
    expect(tokyo.totals).toEqual(utc.totals);
    await a.agent.get(`/api/orgs/${a.orgId}/dashboard?tz=Asia%2FKolkata`).expect(200);

    for (const q of ["tz=Nowhere%2FCity", "tz=", "tz=%2B05%3A30", "extra=1"]) {
      const res = await a.agent.get(`/api/orgs/${a.orgId}/dashboard?${q}`).expect(400);
      expect(res.body.code, q).toBe("VALIDATION_FAILED");
    }
  });

  it("a MEMBER may read it; a non-member gets 404 and an anonymous caller 401", async () => {
    const a = await owner();
    await seed(a, "COMPLETED", daysAgo(0), 4);
    const member = await registerUser(t.app);
    await addMember(t.prisma, a.orgId, member.user.id, "MEMBER");
    const res = await member.agent.get(`/api/orgs/${a.orgId}/dashboard`).expect(200);
    expect(res.body.totals).toMatchObject({ total: 1, recordsProcessed: 4 });

    const outsider = await registerUser(t.app);
    const denied = await outsider.agent.get(`/api/orgs/${a.orgId}/dashboard`).expect(404);
    expect(denied.body.code).toBe("NOT_FOUND");
    await request(t.app.getHttpServer()).get(`/api/orgs/${a.orgId}/dashboard`).expect(401);
  });
});
