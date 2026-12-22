import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { get as httpGet } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { parse } from "csv-parse/sync";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../src/config";
import type { ImportStatus } from "../src/generated/prisma/client";
import { runImport } from "../src/jobs/import.job";
import { runValidation } from "../src/jobs/validation.job";
import { StorageService } from "../src/storage/storage.service";
import { createTestApp } from "./helpers/app";
import { addMember, registerUser, type TestAgent } from "./helpers/auth";
import { resetDb } from "./helpers/db";
import { listKeys } from "./helpers/s3";

// Same dataset and mapping as validation-job.spec.ts, so every-error.csv gives its 12 known errors on 11 rows.
const fields = [
  { key: "email", label: "Email", type: "EMAIL", required: true, unique: true },
  { key: "name", label: "Name", type: "STRING", required: true, unique: false },
  { key: "age", label: "Age", type: "NUMBER", required: false, unique: false },
  { key: "born", label: "Born", type: "DATE", required: false, unique: false },
  { key: "active", label: "Active", type: "BOOLEAN", required: false, unique: false },
  { key: "score", label: "Score", type: "NUMBER", required: false, unique: false },
  { key: "code", label: "Code", type: "STRING", required: false, unique: true },
];
const trim = { type: "TRIM" };
const mappings = {
  mappings: [
    { fieldKey: "email", sourceColumn: "Email", transforms: [trim, { type: "LOWERCASE" }] },
    { fieldKey: "name", sourceColumn: "Name", transforms: [trim] },
    { fieldKey: "age", sourceColumn: "Age", transforms: [trim, { type: "STRING_TO_NUMBER" }] },
    { fieldKey: "born", sourceColumn: "Born", transforms: [{ type: "PARSE_DATE", format: "YYYY-MM-DD" }] },
    { fieldKey: "active", sourceColumn: "Active", transforms: [{ type: "STRING_TO_BOOLEAN" }] },
    { fieldKey: "score", sourceColumn: "Flag", transforms: [{ type: "STRING_TO_BOOLEAN" }] },
    { fieldKey: "code", sourceColumn: "Code", transforms: [trim] },
  ],
};
const everyError = readFileSync(join(__dirname, "fixtures/every-error.csv"), "utf8");
const HEADERS = ["Email", "Name", "Age", "Born", "Active", "Flag", "Code"];
const FAILED_ROWS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 14, 15];
const BREAKDOWN = {
  INVALID_EMAIL: 1,
  INVALID_NUMBER: 2,
  REQUIRED_MISSING: 1,
  INVALID_DATE: 1,
  INVALID_BOOLEAN: 1,
  TYPE_MISMATCH: 1,
  DUPLICATE_IN_FILE: 3,
  UNIQUE_VIOLATION: 1,
  MALFORMED_ROW: 1,
};

type Owner = { agent: TestAgent; orgId: string; user: { id: string; email: string }; datasetId: string };

describe("import results: history, detail, errors, failed-rows CSV, delete", () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  let deps: Parameters<typeof runValidation>[1];

  beforeAll(async () => {
    t = await createTestApp();
    deps = { prisma: t.prisma, storage: t.app.get(StorageService), config };
  });
  beforeEach(() => resetDb(t.prisma));
  const limits = { csvRateLimit: config.csvRateLimit, csvStreamMaxMs: config.csvStreamMaxMs };
  const held: { close(): void }[] = [];
  afterEach(() => {
    for (const h of held.splice(0)) h.close();
    vi.restoreAllMocks();
    Object.assign(config, limits);
  });
  afterAll(() => t.close());

  async function dataset(name = "People"): Promise<Owner> {
    const owner = await registerUser(t.app);
    const ds = await owner.agent.post(`/api/orgs/${owner.orgId}/datasets`).send({ name, fields }).expect(201);
    return { ...owner, datasetId: ds.body.id as string };
  }

  /** Uploads `body` and saves the mapping: a DRAFT with its file in S3. */
  async function draft(owner: Owner, body = everyError, fileName = "people.csv") {
    const up = await owner.agent.post(`/api/orgs/${owner.orgId}/imports`).field("datasetId", owner.datasetId).attach("file", Buffer.from(body), fileName).expect(201);
    const id = up.body.id as string;
    const url = `/api/orgs/${owner.orgId}/imports/${id}`;
    await owner.agent.put(`${url}/config`).send({ config: mappings }).expect(200);
    return { id, url };
  }

  /** A VALIDATED draft; taken@x.com already exists so every-error.csv gets its UNIQUE_VIOLATION. */
  async function validated(owner: Owner, body = everyError) {
    const imp = await draft(owner, body);
    const field = await t.prisma.datasetField.findFirstOrThrow({ where: { datasetId: owner.datasetId, key: "email" } });
    const rec = await t.prisma.record.create({ data: { orgId: owner.orgId, datasetId: owner.datasetId, importId: randomUUID(), rowNumber: 2, data: { email: "taken@x.com" } } });
    await t.prisma.recordUniqueValue.create({ data: { datasetId: owner.datasetId, fieldId: field.id, value: "taken@x.com", recordId: rec.id } });
    await t.prisma.import.update({ where: { id: imp.id }, data: { status: "VALIDATING" } });
    await runValidation(imp.id, deps);
    return imp;
  }

  /** Validated, confirmed and run to the end by the real import job: COMPLETED_WITH_ERRORS. */
  async function completed(owner: Owner, body = everyError) {
    const imp = await validated(owner, body);
    await t.prisma.import.update({ where: { id: imp.id }, data: { status: "PENDING", importRunSeq: 1 } });
    await runImport(imp.id, deps);
    expect((await t.prisma.import.findUniqueOrThrow({ where: { id: imp.id } })).status).toBe("COMPLETED_WITH_ERRORS");
    return imp;
  }

  /** An import row straight in the DB, for history filters (no file needed). */
  const seed = (owner: Owner, status: ImportStatus, createdAt: string, datasetId = owner.datasetId) =>
    t.prisma.import.create({
      data: { orgId: owner.orgId, datasetId, createdById: owner.user.id, fileKey: "k", fileName: `${status}.csv`, fileSize: 1, headers: ["a"], rowCount: 1, status, createdAt: new Date(createdAt) },
    });

  /** Every S3 body StorageService opens from now on (restored by vi.restoreAllMocks). */
  function captureStreams() {
    const storage = t.app.get(StorageService);
    const real = storage.getStream.bind(storage);
    const bodies: Readable[] = [];
    vi.spyOn(storage, "getStream").mockImplementation(async (key) => {
      const b = await real(key);
      bodies.push(b);
      return b;
    });
    return bodies;
  }

  /** ~4 MB of failing rows, so a client that stops reading holds the response (and the S3 read) by backpressure. */
  async function bigFailing() {
    const name = "n".repeat(10_000);
    const lines = Array.from({ length: 400 }, (_, i) => `bad${i},${name},,,,,`);
    const owner = await dataset();
    const imp = await validated(owner, `${HEADERS.join(",")}\n${lines.join("\n")}\n`);
    await t.prisma.import.update({ where: { id: imp.id }, data: { status: "COMPLETED_WITH_ERRORS" } });
    return { owner, imp };
  }

  /** A raw GET that resolves on the response head and then reads nothing, so the server is held by backpressure. */
  async function open(owner: Owner, path: string) {
    const server = t.app.getHttpServer();
    if (!server.listening) await new Promise<void>((r) => server.listen(0, r));
    const { port } = server.address() as AddressInfo;
    const login = await request(server).post("/api/auth/login").send({ email: owner.user.email, password: "password123" }).expect(200);
    const cookie = (login.headers["set-cookie"] as unknown as string[]).map((c) => c.split(";")[0]).join("; ");
    return new Promise<{ status: number; close(): void }>((resolve, reject) => {
      const req = httpGet({ port, path, headers: { cookie } }, (res) => {
        res.pause();
        res.on("error", () => {});
        const h = { status: res.statusCode!, close: () => req.destroy() };
        held.push(h);
        resolve(h);
      });
      req.on("error", (e) => (req.destroyed ? undefined : reject(e)));
    });
  }

  describe("GET history", () => {
    it("lists only confirmed imports, newest first, with the item shape", async () => {
      const owner = await dataset();
      await seed(owner, "DRAFT", "2026-01-01T10:00:00Z");
      await seed(owner, "VALIDATING", "2026-01-01T10:00:00Z");
      await seed(owner, "VALIDATED", "2026-01-01T10:00:00Z");
      const a = await seed(owner, "PENDING", "2026-01-02T10:00:00Z");
      const b = await seed(owner, "COMPLETED", "2026-01-03T10:00:00Z");
      const res = await owner.agent.get(`/api/orgs/${owner.orgId}/imports`).expect(200);
      expect(res.body).toMatchObject({ total: 2, page: 1, pageSize: 20 });
      expect(res.body.items.map((i: { id: string }) => i.id)).toEqual([b.id, a.id]);
      expect(res.body.items[0]).toEqual({
        id: b.id,
        datasetId: owner.datasetId,
        datasetName: "People",
        fileName: "COMPLETED.csv",
        status: "COMPLETED",
        rowCount: 1,
        successCount: 0,
        failedCount: 0,
        createdBy: { id: owner.user.id, name: "Test User" },
        createdAt: "2026-01-03T10:00:00.000Z",
        finishedAt: null,
      });
    });

    it("filters by repeated status, datasetId and inclusive date range", async () => {
      const owner = await dataset();
      const other = await owner.agent.post(`/api/orgs/${owner.orgId}/datasets`).send({ name: "Other", fields }).expect(201);
      const failed = await seed(owner, "FAILED", "2026-02-01T00:00:00Z");
      const cancelled = await seed(owner, "CANCELLED", "2026-02-03T23:59:59Z");
      await seed(owner, "COMPLETED", "2026-02-04T00:00:00Z");
      const elsewhere = await seed(owner, "COMPLETED", "2026-02-02T12:00:00Z", other.body.id);
      const base = `/api/orgs/${owner.orgId}/imports`;
      const ids = async (q: string) => (await owner.agent.get(`${base}?${q}`).expect(200)).body.items.map((i: { id: string }) => i.id).sort();

      expect(await ids("status=FAILED&status=CANCELLED")).toEqual([failed.id, cancelled.id].sort());
      expect(await ids("status=FAILED")).toEqual([failed.id]);
      expect(await ids(`datasetId=${other.body.id}`)).toEqual([elsewhere.id]);
      // from/to are whole days: 2026-02-01 00:00 and 2026-02-03 23:59:59 are in, 2026-02-04 00:00 is out.
      expect(await ids("from=2026-02-01&to=2026-02-03")).toEqual([failed.id, cancelled.id, elsewhere.id].sort());
      expect(await ids("from=2026-02-02")).toHaveLength(3);
    });

    it("paginates with a total", async () => {
      const owner = await dataset();
      for (let d = 1; d <= 5; d++) await seed(owner, "COMPLETED", `2026-03-0${d}T00:00:00Z`);
      const res = await owner.agent.get(`/api/orgs/${owner.orgId}/imports?page=2&pageSize=2`).expect(200);
      expect(res.body).toMatchObject({ total: 5, page: 2, pageSize: 2 });
      expect(res.body.items.map((i: { createdAt: string }) => i.createdAt)).toEqual(["2026-03-03T00:00:00.000Z", "2026-03-02T00:00:00.000Z"]);
    });

    it("rejects bad queries", async () => {
      const owner = await dataset();
      const base = `/api/orgs/${owner.orgId}/imports`;
      for (const q of ["status=DRAFT", "status=NOPE", "pageSize=101", "page=0", "page=10001", "from=2026-13-01", "to=yesterday", "datasetId=x", "extra=1", "from=2026-02-02&to=2026-02-01"]) {
        const res = await owner.agent.get(`${base}?${q}`);
        expect(res.status, q).toBe(400);
        expect(res.body.code).toBe("VALIDATION_FAILED");
      }
    });

    it("never shows another org's imports", async () => {
      const a = await dataset();
      const b = await dataset();
      await seed(a, "COMPLETED", "2026-01-01T00:00:00Z");
      const res = await b.agent.get(`/api/orgs/${b.orgId}/imports?datasetId=${a.datasetId}`).expect(200);
      expect(res.body).toMatchObject({ items: [], total: 0 });
    });
  });

  describe("GET history: mine=1 and tz", () => {
    it("mine=1 lists the caller's own drafts only; without it drafts stay hidden", async () => {
      const a = await dataset();
      const b = await registerUser(t.app);
      await addMember(t.prisma, a.orgId, b.user.id, "MEMBER");
      const mine = await seed(a, "DRAFT", "2026-04-01T00:00:00Z");
      const mineValidated = await seed(a, "VALIDATED", "2026-04-02T00:00:00Z");
      const done = await seed(a, "COMPLETED", "2026-04-03T00:00:00Z");
      const theirs = await t.prisma.import.create({
        data: { orgId: a.orgId, datasetId: a.datasetId, createdById: b.user.id, fileKey: "k", fileName: "b.csv", fileSize: 1, headers: ["a"], rowCount: 1, status: "VALIDATED" },
      });
      const base = `/api/orgs/${a.orgId}/imports`;
      const ids = async (agent: TestAgent, q: string) => (await agent.get(`${base}?${q}`).expect(200)).body.items.map((i: { id: string }) => i.id).sort();

      expect(await ids(a.agent, "mine=1&status=DRAFT&status=VALIDATED")).toEqual([mine.id, mineValidated.id].sort());
      expect(await ids(b.agent, "mine=1&status=DRAFT&status=VALIDATED")).toEqual([theirs.id]);
      expect(await ids(a.agent, "mine=1")).toEqual([done.id]);
      expect(await ids(a.agent, "")).toEqual([done.id]);
      for (const q of ["status=DRAFT", "status=VALIDATED", "mine=0&status=DRAFT", "mine=1&status=VALIDATING"]) {
        expect((await a.agent.get(`${base}?${q}`)).status, q).toBe(400);
      }
    });

    it("tz moves the day bounds: 23:30 UTC on 2026-02-01 is 2026-02-02 in Asia/Tokyo", async () => {
      const owner = await dataset();
      const late = await seed(owner, "COMPLETED", "2026-02-01T23:30:00Z");
      const base = `/api/orgs/${owner.orgId}/imports`;
      const ids = async (q: string) => (await owner.agent.get(`${base}?${q}`).expect(200)).body.items.map((i: { id: string }) => i.id);
      expect(await ids("from=2026-02-01&to=2026-02-01")).toEqual([late.id]);
      expect(await ids("from=2026-02-01&to=2026-02-01&tz=UTC")).toEqual([late.id]);
      expect(await ids("from=2026-02-01&to=2026-02-01&tz=Asia%2FTokyo")).toEqual([]);
      expect(await ids("from=2026-02-02&to=2026-02-02&tz=Asia%2FTokyo")).toEqual([late.id]);
      // Browsers send current IANA names that Node's list only has under their old alias (Asia/Calcutta).
      expect(await ids("from=2026-02-02&to=2026-02-02&tz=Asia%2FKolkata")).toEqual([late.id]);
      expect(await ids("from=2026-02-01&to=2026-02-01&tz=Etc%2FUTC")).toEqual([late.id]);
      for (const tz of ["Mars%2FOlympus", "", "utc%3B%20DROP", "%2B05%3A30"]) {
        const res = await owner.agent.get(`${base}?tz=${tz}`);
        expect(res.status, tz).toBe(400);
        expect(res.body.code).toBe("VALIDATION_FAILED");
      }
    });
  });

  describe("GET detail", () => {
    it("returns the import with datasetName and without the storage key", async () => {
      const owner = await dataset();
      const imp = await completed(owner);
      const res = await owner.agent.get(imp.url).expect(200);
      expect(res.body).toMatchObject({
        id: imp.id,
        datasetId: owner.datasetId,
        datasetName: "People",
        status: "COMPLETED_WITH_ERRORS",
        headers: HEADERS,
        rowCount: 14,
        validRows: 3,
        invalidRows: 11,
        successCount: 3,
        failedCount: 11,
        lastError: null,
        cancelRequestedAt: null,
        config: mappings,
        createdBy: { name: "Test User" },
      });
      expect(res.body.finishedAt).toEqual(expect.any(String));
      expect(res.body).not.toHaveProperty("fileKey");
      expect(res.body).not.toHaveProperty("dataset");
    });

    it("another org's import, or an unknown id, is 404", async () => {
      const a = await dataset();
      const b = await dataset();
      const imp = await draft(a);
      await b.agent.get(`/api/orgs/${b.orgId}/imports/${imp.id}`).expect(404);
      await a.agent.get(`/api/orgs/${a.orgId}/imports/${randomUUID()}`).expect(404);
    });
  });

  describe("GET errors", () => {
    it("breakdown matches every-error.csv; items are paged in row order", async () => {
      const owner = await dataset();
      const imp = await validated(owner);
      const res = await owner.agent.get(`${imp.url}/errors?pageSize=5`).expect(200);
      expect(res.body.breakdown).toEqual(BREAKDOWN);
      expect(res.body.total).toBe(12);
      expect(res.body.items).toHaveLength(5);
      expect(res.body.items[0]).toMatchObject({ rowNumber: 3, sourceColumn: "Email", fieldKey: "email", errorType: "INVALID_EMAIL", message: '"bob@" is not a valid email address' });
      const page3 = await owner.agent.get(`${imp.url}/errors?pageSize=5&page=3`).expect(200);
      expect(page3.body.items.map((e: { rowNumber: number }) => e.rowNumber)).toEqual([14, 15]);
      // The client keeps page 1's breakdown and total; later pages skip the scan over every error.
      expect(page3.body).toMatchObject({ total: null, breakdown: null });
    });

    it("filters by errorType; the breakdown stays whole", async () => {
      const owner = await dataset();
      const imp = await validated(owner);
      const res = await owner.agent.get(`${imp.url}/errors?errorType=DUPLICATE_IN_FILE`).expect(200);
      expect(res.body.total).toBe(3);
      expect(res.body.items.map((e: { rowNumber: number }) => e.rowNumber)).toEqual([9, 14, 15]);
      expect(res.body.breakdown).toEqual(BREAKDOWN);
    });

    it("rejects bad queries and hides another org's import", async () => {
      const a = await dataset();
      const b = await dataset();
      const imp = await draft(a);
      for (const q of ["errorType=NOPE", "pageSize=101", "page=0", "x=1"]) {
        expect((await a.agent.get(`${imp.url}/errors?${q}`)).status, q).toBe(400);
      }
      await b.agent.get(`/api/orgs/${b.orgId}/imports/${imp.id}/errors`).expect(404);
    });

    it.runIf(process.env.PERF)("perf: page 1 and page 2 at 1M errors", async () => {
      const owner = await dataset();
      const imp = await validated(owner);
      await t.prisma.$executeRaw`
        INSERT INTO "ImportRowError" (id, "importId", "rowNumber", "errorType", message, phase)
        SELECT gen_random_uuid(), ${imp.id}, 100 + g, (ARRAY['INVALID_EMAIL','INVALID_NUMBER','REQUIRED_MISSING']::"ErrorType"[])[1 + g % 3], 'x', 'VALIDATION'
        FROM generate_series(1, 1000000) g`;
      await t.prisma.$executeRaw`ANALYZE "ImportRowError"`;
      for (const page of [1, 2]) {
        const ms: number[] = [];
        for (let i = 0; i < 7; i++) {
          const start = performance.now();
          await owner.agent.get(`${imp.url}/errors?page=${page}`).expect(200);
          ms.push(performance.now() - start);
        }
        ms.sort((a, b) => a - b);
        console.log(`PERF errors page ${page} at 1M errors: median ${Math.round(ms[3])} ms (min ${Math.round(ms[0])}, max ${Math.round(ms[6])})`);
      }
    }, 300_000);
  });

  describe("GET failed-rows.csv", () => {
    const download = (agent: TestAgent, url: string) => agent.get(`${url}/failed-rows.csv`);

    it("streams exactly the failed rows with original cells, _row_number and formatted _errors", async () => {
      const owner = await dataset();
      const imp = await completed(owner);
      const res = await download(owner.agent, imp.url).expect(200);
      expect(res.headers["content-type"]).toBe("text/csv; charset=utf-8");
      expect(res.headers["content-disposition"]).toBe("attachment; filename=people-failed-rows.csv");
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["cache-control"]).toBe("private, no-store");

      const rows = parse(res.text) as string[][];
      expect(rows[0]).toEqual([...HEADERS, "_row_number", "_errors"]);
      const body = rows.slice(1);
      expect(body.map((r) => Number(r[7]))).toEqual(FAILED_ROWS);
      for (const r of body) expect(r).toHaveLength(9);
      const byRow = new Map(body.map((r) => [Number(r[7]), r]));
      expect(byRow.get(3)!.slice(0, 7)).toEqual(["bob@", "Bob", "", "", "", "", ""]);
      expect(byRow.get(3)![8]).toBe('Row 3, column "Email": "bob@" is not a valid email address.');
      // Row 4 has two errors, joined with "; ", each formatted.
      const row4 = byRow.get(4)![8].split("; ");
      expect(row4).toHaveLength(2);
      for (const m of row4) expect(m).toMatch(/^Row 4, column "(Name|Age)": /);
      expect(byRow.get(15)!.slice(0, 7)).toEqual(["kim@x.com", "Kim", "", "", "", "", "A1"]);
      // The short (malformed) row is padded so the extra columns stay aligned.
      expect(byRow.get(11)!.slice(0, 2)).toEqual(["hal@x.com", "Hal"]);
      expect(byRow.get(11)![8]).toMatch(/^Row 11: /);
    });

    it("escapes cells with commas, quotes and newlines so they parse back intact; formula cells get a ' prefix", async () => {
      const owner = await dataset();
      const body = `${HEADERS.join(",")}\nok@x.com,Ok,,,,,\nbob@,"Smith, ""Jr""","1,5",,,"=HYPERLINK(""http://x"")","two\nlines"\n`;
      const imp = await completed(owner, body);
      const res = await download(owner.agent, imp.url).expect(200);
      const rows = parse(res.text) as string[][];
      expect(rows).toHaveLength(2);
      expect(rows[1].slice(0, 7)).toEqual(["bob@", 'Smith, "Jr"', "1,5", "", "", `'=HYPERLINK("http://x")`, "two\nlines"]);
      expect(rows[1][7]).toBe("3");
    });

    it("groups a row's errors across the 1,000-error page boundary", async () => {
      // 400 rows x 3 errors (name, age, born) = 1,200 errors; error 1,000 is the first of row 335's three.
      const lines = Array.from({ length: 400 }, (_, i) => `u${i}@x.com,,abc,bad,,,`);
      const owner = await dataset();
      const imp = await validated(owner, `${HEADERS.join(",")}\n${lines.join("\n")}\n`);
      expect(await t.prisma.importRowError.count({ where: { importId: imp.id } })).toBe(1200);
      await t.prisma.import.update({ where: { id: imp.id }, data: { status: "COMPLETED_WITH_ERRORS" } });
      const rows = (parse((await download(owner.agent, imp.url).expect(200)).text) as string[][]).slice(1);
      expect(rows.map((r) => Number(r[7]))).toEqual(Array.from({ length: 400 }, (_, i) => i + 2));
      for (const r of rows) expect(r[8].split("; "), r[7]).toHaveLength(3);
    });

    it("stops reading the file after the last failed row", async () => {
      // One failure on row 2, then ~400 KB of valid rows: more than the parse pipeline buffers.
      const lines = ["bob@,Bob,,,,,", ...Array.from({ length: 20_000 }, (_, i) => `u${i}@x.com,N${i},,,,,`)];
      const owner = await dataset();
      const imp = await validated(owner, `${HEADERS.join(",")}\n${lines.join("\n")}\n`);
      await t.prisma.import.update({ where: { id: imp.id }, data: { status: "COMPLETED_WITH_ERRORS" } });
      const bodies = captureStreams();
      const res = await download(owner.agent, imp.url).expect(200);
      expect(res.text).toBe(`${HEADERS.join(",")},_row_number,_errors\nbob@,Bob,,,,,,2,"Row 2, column ""Email"": ""bob@"" is not a valid email address."\n`);
      await vi.waitFor(() => expect(bodies[0]?.destroyed).toBe(true));
      expect(bodies[0].readableEnded).toBe(false);
    });

    it("an import with no errors downloads as the header row only", async () => {
      const owner = await dataset();
      const imp = await validated(owner, `${HEADERS.join(",")}\nok@x.com,Ok,,,,,\n`);
      await t.prisma.import.update({ where: { id: imp.id }, data: { status: "COMPLETED" } });
      const res = await download(owner.agent, imp.url).expect(200);
      expect(res.text).toBe(`${HEADERS.join(",")},_row_number,_errors\n`);
    });

    it("a client disconnect aborts the S3 read", async () => {
      const { owner, imp } = await bigFailing();
      const bodies = captureStreams();
      const held = await open(owner, `${imp.url}/failed-rows.csv`);
      expect(held.status).toBe(200);
      held.close();
      await vi.waitFor(() => expect(bodies[0]?.destroyed).toBe(true));
      expect(bodies[0].readableEnded).toBe(false);
    });

    it("is throttled per user", async () => {
      config.csvRateLimit = 2;
      const owner = await dataset();
      const imp = await completed(owner);
      await download(owner.agent, imp.url).expect(200);
      await download(owner.agent, imp.url).expect(200);
      await download(owner.agent, imp.url).expect(429);
    });

    it("caps a user at 2 downloads in flight and releases the slot when one ends", async () => {
      config.csvRateLimit = 1000; // the retries below must not hit the throttle
      const { owner, imp } = await bigFailing();
      const url = `${imp.url}/failed-rows.csv`;
      const first = await open(owner, url);
      const second = await open(owner, url);
      expect([first.status, second.status]).toEqual([200, 200]);
      const third = await download(owner.agent, imp.url).expect(429);
      expect(third.body.code).toBe("TOO_MANY_DOWNLOADS");
      // Another user is not affected.
      const other = await dataset();
      const otherImp = await completed(other);
      await download(other.agent, otherImp.url).expect(200);

      first.close();
      await vi.waitFor(async () => {
        const again = await open(owner, url);
        again.close();
        expect(again.status).toBe(200);
      });
      second.close();
    }, 20_000);

    it("a stream past the deadline is cut off, its S3 read aborted and its slot released", async () => {
      config.csvStreamMaxMs = 500;
      const { owner, imp } = await bigFailing();
      const url = `${imp.url}/failed-rows.csv`;
      const bodies = captureStreams();
      const streams = [await open(owner, url), await open(owner, url)];
      expect(streams.map((h) => h.status)).toEqual([200, 200]);
      await vi.waitFor(() => expect(bodies.map((b) => b.destroyed)).toEqual([true, true]), { timeout: 5000 });
      for (const b of bodies) expect(b.readableEnded).toBe(false);
      // Both slots are free again, though the paused clients never closed their side.
      await download(owner.agent, imp.url).expect(200);
    }, 20_000);

    it("sanitizes an untrusted file name in Content-Disposition", async () => {
      const owner = await dataset();
      const imp = await completed(owner);
      await t.prisma.import.update({ where: { id: imp.id }, data: { fileName: 'Résumé "Q1"\r\nX-Evil: 1.csv' } });
      const res = await download(owner.agent, imp.url).expect(200);
      expect(res.headers["x-evil"]).toBeUndefined();
      expect(res.headers["content-disposition"]).toBe(
        `attachment; filename="R?sum? \\"Q1\\"??X-Evil: 1-failed-rows.csv"; filename*=UTF-8''R%C3%A9sum%C3%A9%20%22Q1%22%0D%0AX-Evil%3A%201-failed-rows.csv`,
      );
    });

    it("is 409 INVALID_STATE for a draft and 404 for another org", async () => {
      const a = await dataset();
      const b = await dataset();
      const imp = await validated(a);
      const res = await download(a.agent, imp.url).expect(409);
      expect(res.body.code).toBe("INVALID_STATE");
      await download(b.agent, `/api/orgs/${b.orgId}/imports/${imp.id}`).expect(404);
    });
  });

  describe("DELETE", () => {
    it("deletes a draft, its errors and its S3 object", async () => {
      const owner = await dataset();
      const imp = await validated(owner);
      const prefix = `orgs/${owner.orgId}/imports/${imp.id}`;
      expect(await listKeys(prefix)).toHaveLength(1);
      expect(await t.prisma.importRowError.count({ where: { importId: imp.id } })).toBe(12);

      await owner.agent.delete(imp.url).expect(204);
      expect(await t.prisma.import.findUnique({ where: { id: imp.id } })).toBeNull();
      expect(await t.prisma.importRowError.count({ where: { importId: imp.id } })).toBe(0);
      expect(await listKeys(prefix)).toEqual([]);
      await owner.agent.get(imp.url).expect(404);
    });

    it("deleting a PENDING or COMPLETED import is 409 and changes nothing", async () => {
      const owner = await dataset();
      for (const status of ["PENDING", "COMPLETED_WITH_ERRORS"] as const) {
        const imp = await draft(owner);
        await t.prisma.import.update({ where: { id: imp.id }, data: { status } });
        const res = await owner.agent.delete(imp.url).expect(409);
        expect(res.body.code).toBe("INVALID_STATE");
        expect((await t.prisma.import.findUniqueOrThrow({ where: { id: imp.id } })).status).toBe(status);
        expect(await listKeys(`orgs/${owner.orgId}/imports/${imp.id}`)).toHaveLength(1);
      }
    });

    it("another org's draft is 404 and survives", async () => {
      const a = await dataset();
      const b = await dataset();
      const imp = await draft(a);
      await b.agent.delete(`/api/orgs/${b.orgId}/imports/${imp.id}`).expect(404);
      expect(await t.prisma.import.findUnique({ where: { id: imp.id } })).not.toBeNull();
      expect(await listKeys(`orgs/${a.orgId}/imports/${imp.id}`)).toHaveLength(1);
    });
  });
});
