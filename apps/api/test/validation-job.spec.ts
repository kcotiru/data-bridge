import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { type Job, Queue } from "bullmq";
import IORedis from "ioredis";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../src/config";
import { createProcessor } from "../src/jobs/processor";
import { runValidation } from "../src/jobs/validation.job";
import { ImportQueue, type ImportJobData, QUEUE_NAME } from "../src/queue/import-queue";
import { StorageService } from "../src/storage/storage.service";
import { createTestApp } from "./helpers/app";
import { registerUser } from "./helpers/auth";
import { resetDb } from "./helpers/db";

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
    { fieldKey: "score", sourceColumn: "Flag", transforms: [{ type: "STRING_TO_BOOLEAN" }] }, // a boolean into NUMBER
    { fieldKey: "code", sourceColumn: "Code", transforms: [trim] },
  ],
};
const everyError = readFileSync(join(__dirname, "fixtures/every-error.csv"), "utf8");
const HEADER = "Email,Name,Age,Born,Active,Flag,Code";
const row = (i: number, email = `u${i}@x.com`) => `${email},N${i},,,,,`;

describe("validation job and POST validate", () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  let deps: Parameters<typeof runValidation>[1];
  let redis: IORedis;
  let queue: Queue;

  beforeAll(async () => {
    t = await createTestApp();
    deps = { prisma: t.prisma, storage: t.app.get(StorageService), config };
    redis = new IORedis(config.redisUrl, { maxRetriesPerRequest: null });
    queue = new Queue(QUEUE_NAME, { connection: redis });
  });
  beforeEach(() => resetDb(t.prisma));
  afterEach(async () => {
    vi.restoreAllMocks();
    await queue.obliterate({ force: true }); // no job leaks into the next test or spec
  });
  afterAll(async () => {
    await queue.close();
    await redis.quit();
    await t.close();
  });

  /** A DRAFT with every-error.csv (or `body`) uploaded and the config saved. */
  async function draft(body = everyError) {
    const owner = await registerUser(t.app);
    const ds = await owner.agent.post(`/api/orgs/${owner.orgId}/datasets`).send({ name: "People", fields }).expect(201);
    const up = await owner.agent.post(`/api/orgs/${owner.orgId}/imports`).field("datasetId", ds.body.id).attach("file", Buffer.from(body), "people.csv").expect(201);
    const url = `/api/orgs/${owner.orgId}/imports/${up.body.id}`;
    await owner.agent.put(`${url}/config`).send({ config: mappings }).expect(200);
    return { ...owner, id: up.body.id as string, datasetId: ds.body.id as string, url };
  }

  /** A record holding `value` in the dataset's `key` unique field, as the import job would write it. */
  async function existing(datasetId: string, orgId: string, key: string, value: string) {
    const field = await t.prisma.datasetField.findFirstOrThrow({ where: { datasetId, key } });
    const rec = await t.prisma.record.create({ data: { orgId, datasetId, importId: randomUUID(), rowNumber: 2, data: { [key]: value } } });
    await t.prisma.recordUniqueValue.create({ data: { datasetId, fieldId: field.id, value, recordId: rec.id } });
  }

  const validating = (id: string) => t.prisma.import.update({ where: { id }, data: { status: "VALIDATING" } });
  const pairs = async (importId: string) =>
    (await t.prisma.importRowError.findMany({ where: { importId }, orderBy: [{ rowNumber: "asc" }, { fieldKey: "asc" }] })).map((e) => [e.rowNumber, e.errorType]);

  const expected = [
    [3, "INVALID_EMAIL"],
    [4, "INVALID_NUMBER"], // row 4 has two errors (age, name) and still counts as one invalid row
    [4, "REQUIRED_MISSING"],
    [5, "INVALID_NUMBER"],
    [6, "INVALID_DATE"],
    [7, "INVALID_BOOLEAN"],
    [8, "TYPE_MISMATCH"],
    [9, "DUPLICATE_IN_FILE"], // second "ann@x.com"; row 2 (the first) is clean
    [10, "UNIQUE_VIOLATION"],
    [11, "MALFORMED_ROW"],
    [14, "DUPLICATE_IN_FILE"], // third "ann@x.com"
    [15, "DUPLICATE_IN_FILE"], // code "A1" again; empty codes on rows 3-14 never count
  ];

  it("every-error.csv gives exactly one expected (row, type) per error and the row counts", async () => {
    const { id, datasetId, orgId } = await draft();
    await existing(datasetId, orgId, "email", "taken@x.com");
    await validating(id);

    await runValidation(id, deps);

    expect(await pairs(id)).toEqual(expected);
    const imp = await t.prisma.import.findUniqueOrThrow({ where: { id } });
    // invalidRows counts rows, not errors: 12 errors on 11 rows.
    expect(expected).toHaveLength(12);
    expect(imp).toMatchObject({ status: "VALIDATED", validRows: 3, invalidRows: 11, processedRows: 14, lastError: null });
    expect(imp.validatedAt).toBeInstanceOf(Date);
    // Reason only, as processRow builds it: formatError adds "Row n, column ..." later.
    const errs = await t.prisma.importRowError.findMany({ where: { importId: id }, orderBy: { rowNumber: "asc" } });
    expect(errs[0]).toMatchObject({ phase: "VALIDATION", sourceColumn: "Email", fieldKey: "email", message: '"bob@" is not a valid email address' });
    expect(errs.find((e) => e.rowNumber === 15)).toMatchObject({ sourceColumn: "Code", fieldKey: "code" });
    for (const e of errs) expect(e.message).not.toMatch(/^Row /);
  });

  it("re-running replaces the previous VALIDATION errors", async () => {
    const { id, datasetId, orgId } = await draft();
    await existing(datasetId, orgId, "email", "taken@x.com");
    await validating(id);
    await runValidation(id, deps);
    await validating(id);
    await runValidation(id, deps);
    expect(await pairs(id)).toEqual(expected);
  });

  it("finds duplicates and existing values across 1,000-row chunks", async () => {
    const lines = Array.from({ length: 2500 }, (_, i) => row(i));
    lines[1800] = row(1800, "u5@x.com"); // file row 1802 repeats file row 7
    lines[2100] = row(2100, "taken@x.com"); // file row 2102, third chunk
    const { id, datasetId, orgId } = await draft(`${HEADER}\n${lines.join("\n")}\n`);
    await existing(datasetId, orgId, "email", "taken@x.com");
    await validating(id);
    await runValidation(id, deps);
    expect(await pairs(id)).toEqual([
      [1802, "DUPLICATE_IN_FILE"],
      [2102, "UNIQUE_VIOLATION"],
    ]);
    expect(await t.prisma.import.findUniqueOrThrow({ where: { id } })).toMatchObject({ validRows: 2498, invalidRows: 2, processedRows: 2500 });
  });

  it("stops quietly when the draft is deleted mid-run, without reading the rest of the file", async () => {
    const { id } = await draft();
    await validating(id);
    const total = 20_000;
    let yielded = 0;
    async function* file() {
      yield `${HEADER}\n`;
      for (; yielded < total; yielded++) {
        if (yielded === 1500) await t.prisma.import.delete({ where: { id } });
        yield `${row(yielded)}\n`;
      }
    }
    vi.spyOn(deps.storage, "getStream").mockResolvedValue(Readable.from(file()));

    await expect(runValidation(id, deps)).resolves.toBeUndefined();
    expect(await t.prisma.import.count({ where: { id } })).toBe(0);
    expect(await t.prisma.importRowError.count({ where: { importId: id } })).toBe(0);
    expect(yielded).toBeLessThan(total);
  });

  it("a storage error puts the draft back to DRAFT with a generic lastError and rethrows", async () => {
    const { id } = await draft();
    await validating(id);
    vi.spyOn(deps.storage, "getStream").mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.5:9000"));

    await expect(runValidation(id, deps)).rejects.toThrow("ECONNREFUSED");
    const imp = await t.prisma.import.findUniqueOrThrow({ where: { id } });
    expect(imp.status).toBe("DRAFT");
    expect(imp.lastError).toEqual(expect.any(String));
    expect(imp.lastError).not.toContain("10.0.0.5"); // internal detail stays in the log
  });

  it("does nothing for an import that is not VALIDATING (stale or repeated job)", async () => {
    const { id } = await draft();
    await runValidation(id, deps);
    expect(await t.prisma.import.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "DRAFT", processedRows: 0 });
    await expect(runValidation(randomUUID(), deps)).resolves.toBeUndefined();
  });

  it("POST validate twice at once: one 202, one 409 INVALID_STATE, exactly one job", async () => {
    const { agent, url, id } = await draft();
    const res = await Promise.all([agent.post(`${url}/validate`), agent.post(`${url}/validate`)]);
    const byStatus = res.sort((a, b) => a.status - b.status);
    expect(byStatus.map((r) => r.status)).toEqual([202, 409]);
    expect(byStatus[0].body).toEqual({ id, status: "VALIDATING" });
    expect(byStatus[1].body.code).toBe("INVALID_STATE");

    const jobs = await queue.getJobs(["waiting", "delayed", "prioritized", "active"]);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ name: "validate", data: { importId: id }, opts: expect.objectContaining({ attempts: 1 }) });
    expect((await t.prisma.import.findUniqueOrThrow({ where: { id } })).status).toBe("VALIDATING");
  });

  it("POST validate without a saved config is 400 INVALID_CONFIG", async () => {
    const owner = await registerUser(t.app);
    const ds = await owner.agent.post(`/api/orgs/${owner.orgId}/datasets`).send({ name: "People", fields }).expect(201);
    const up = await owner.agent.post(`/api/orgs/${owner.orgId}/imports`).field("datasetId", ds.body.id).attach("file", Buffer.from(everyError), "p.csv").expect(201);
    const res = await owner.agent.post(`/api/orgs/${owner.orgId}/imports/${up.body.id}/validate`).expect(400);
    expect(res.body.code).toBe("INVALID_CONFIG");
    expect(await queue.count()).toBe(0);
  });

  it("POST validate re-checks a saved config against the current schema (400 INVALID_CONFIG, stays DRAFT)", async () => {
    const { agent, url, id, datasetId } = await draft();
    // Schema edits are allowed while DRAFT: a required field added after the config was saved.
    await t.prisma.datasetField.create({ data: { datasetId, key: "phone", label: "Phone", type: "STRING", required: true, position: 99 } });
    const res = await agent.post(`${url}/validate`).expect(400);
    expect(res.body).toMatchObject({ code: "INVALID_CONFIG", details: [expect.stringContaining('"phone"')] });
    expect((await t.prisma.import.findUniqueOrThrow({ where: { id } })).status).toBe("DRAFT");
    expect(await queue.count()).toBe(0);
  });

  it("POST validate on a VALIDATED import is 409 INVALID_STATE", async () => {
    const { agent, url, id } = await draft();
    await t.prisma.import.update({ where: { id }, data: { status: "VALIDATED" } });
    expect((await agent.post(`${url}/validate`).expect(409)).body.code).toBe("INVALID_STATE");
  });

  it("a failed enqueue puts the import back to DRAFT with lastError", async () => {
    const { agent, url, id } = await draft();
    vi.spyOn(t.app.get(ImportQueue), "enqueueValidate").mockRejectedValue(new Error("redis down"));
    const res = await agent.post(`${url}/validate`).expect(503);
    expect(res.body.code).toBe("QUEUE_UNAVAILABLE");
    const imp = await t.prisma.import.findUniqueOrThrow({ where: { id } });
    expect(imp.status).toBe("DRAFT");
    expect(imp.lastError).toEqual(expect.any(String));
  });

  it("POST validate: another org is 404, no session is 401", async () => {
    const a = await draft();
    const b = await registerUser(t.app);
    expect((await b.agent.post(`/api/orgs/${b.orgId}/imports/${a.id}/validate`).expect(404)).body.code).toBe("NOT_FOUND");
    await b.agent.post(`${a.url}/validate`).expect(404); // not a member of a's org
    const { default: request } = await import("supertest");
    await request(t.app.getHttpServer()).post(`${a.url}/validate`).expect(401);
    expect((await t.prisma.import.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("DRAFT");
  });

  it("ImportQueue: run jobs use the seq in the id, removeRun removes only a waiting job", async () => {
    const q = t.app.get(ImportQueue);
    const id = randomUUID();
    await q.enqueueRun(id, 1);
    const [job] = await queue.getJobs(["waiting"]);
    expect(job).toMatchObject({ name: "run", data: { importId: id } });
    expect(job.opts).toMatchObject({ attempts: config.importJobAttempts, backoff: { type: "exponential", delay: config.importJobBackoffMs } });
    expect(await q.removeRun(id, 1)).toBe(true);
    expect(await q.removeRun(id, 1)).toBe(false);
    expect(await queue.count()).toBe(0);
  });

  it("processor runs validate jobs and rejects unknown job names", async () => {
    const { id } = await draft();
    await validating(id);
    const handle = createProcessor(deps);
    await handle({ name: "validate", data: { importId: id } } as Job<ImportJobData>);
    expect((await t.prisma.import.findUniqueOrThrow({ where: { id } })).status).toBe("VALIDATED");
    await expect(handle({ name: "nope", data: { importId: id } } as Job<ImportJobData>)).rejects.toThrow('Unknown job "nope"');
  });

  it.runIf(process.env.PERF)("perf: 100k rows, one unique field", async () => {
    const body = `${HEADER}\n${Array.from({ length: 100_000 }, (_, i) => row(i)).join("\n")}\n`;
    const saved = config.importMaxFileBytes;
    config.importMaxFileBytes = 50 * 1024 * 1024;
    const { id, datasetId } = await draft(body).finally(() => (config.importMaxFileBytes = saved));
    await t.prisma.datasetField.updateMany({ where: { datasetId, key: "code" }, data: { unique: false } }); // one unique field: email
    await validating(id);
    global.gc?.();
    const base = process.memoryUsage().heapUsed;
    let peak = base;
    const timer = setInterval(() => (peak = Math.max(peak, process.memoryUsage().heapUsed)), 5);
    const start = performance.now();
    await runValidation(id, deps);
    const ms = performance.now() - start;
    clearInterval(timer);
    console.log(`PERF 100k rows: ${Math.round(ms)} ms, heap base ${(base / 2 ** 20).toFixed(1)} MiB, peak ${(peak / 2 ** 20).toFixed(1)} MiB, delta ${((peak - base) / 2 ** 20).toFixed(1)} MiB`);
    expect(await t.prisma.import.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "VALIDATED", validRows: 100_000 });
  }, 120_000);
});
