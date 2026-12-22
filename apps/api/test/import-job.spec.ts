import type { Job } from "bullmq";
import { Queue, UnrecoverableError } from "bullmq";
import IORedis from "ioredis";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../src/config";
import { runImport } from "../src/jobs/import.job";
import { createProcessor, handleFailedJob } from "../src/jobs/processor";
import { runValidation } from "../src/jobs/validation.job";
import { CsvFormatError } from "../src/pipeline/csv";
import { ImportQueue, type ImportJobData, QUEUE_NAME } from "../src/queue/import-queue";
import { StorageService } from "../src/storage/storage.service";
import { createTestApp } from "./helpers/app";
import { registerUser, type TestAgent } from "./helpers/auth";
import { resetDb } from "./helpers/db";

// "constructor" is a legal field key (^[a-z][a-z0-9_]*$): Record.data must still be a plain object with only the field keys.
const fields = [
  { key: "email", label: "Email", type: "EMAIL", required: true, unique: true },
  { key: "name", label: "Name", type: "STRING", required: true, unique: false },
  { key: "constructor", label: "Ctor", type: "STRING", required: false, unique: false },
];
const trim = { type: "TRIM" };
const mappings = {
  mappings: [
    { fieldKey: "email", sourceColumn: "Email", transforms: [trim, { type: "LOWERCASE" }] },
    { fieldKey: "name", sourceColumn: "Name", transforms: [trim] },
    { fieldKey: "constructor", sourceColumn: "Ctor", transforms: [trim] },
  ],
};
const HEADER = "Email,Name,Ctor";
const csv = (lines: string[]) => `${HEADER}\n${lines.join("\n")}\n`;
const line = (i: number, email = `u${i}@x.com`, name = `N${i}`) => `${email},${name},c${i}`;

// 55 data rows (file rows 2..56). Three are invalid at validation: a bad email (row 5), an in-file duplicate of
// u5@x.com (row 22) and a missing name (row 42). With IMPORT_BATCH_SIZE = 10: batch 1 = rows 2-11 (9 valid).
const ROWS = Array.from({ length: 55 }, (_, i) => (i === 3 ? line(i, "bad") : i === 20 ? line(i, "u5@x.com") : i === 40 ? line(i, undefined, "") : line(i)));
const VALID = 52;

describe("import job, confirm, cancel, retry", () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  let deps: Parameters<typeof runImport>[1];
  let redis: IORedis;
  let queue: Queue;
  const savedBatch = config.importBatchSize;

  beforeAll(async () => {
    t = await createTestApp();
    deps = { prisma: t.prisma, storage: t.app.get(StorageService), config };
    redis = new IORedis(config.redisUrl, { maxRetriesPerRequest: null });
    queue = new Queue(QUEUE_NAME, { connection: redis });
    config.importBatchSize = 10;
  });
  beforeEach(() => resetDb(t.prisma));
  afterEach(async () => {
    vi.restoreAllMocks();
    await queue.obliterate({ force: true });
  });
  afterAll(async () => {
    config.importBatchSize = savedBatch;
    await queue.close();
    await redis.quit();
    await t.close();
  });

  async function dataset() {
    const owner = await registerUser(t.app);
    const ds = await owner.agent.post(`/api/orgs/${owner.orgId}/datasets`).send({ name: "People", fields }).expect(201);
    return { ...owner, datasetId: ds.body.id as string };
  }

  /** A VALIDATED import of `body`, prepared through runValidation. */
  async function validated(owner: { agent: TestAgent; orgId: string; datasetId: string }, body = csv(ROWS)) {
    const up = await owner.agent.post(`/api/orgs/${owner.orgId}/imports`).field("datasetId", owner.datasetId).attach("file", Buffer.from(body), "p.csv").expect(201);
    const id = up.body.id as string;
    const url = `/api/orgs/${owner.orgId}/imports/${id}`;
    await owner.agent.put(`${url}/config`).send({ config: mappings }).expect(200);
    await t.prisma.import.update({ where: { id }, data: { status: "VALIDATING" } });
    await runValidation(id, deps);
    expect((await t.prisma.import.findUniqueOrThrow({ where: { id } })).status).toBe("VALIDATED");
    return { id, url };
  }

  /** A dataset with one VALIDATED import of the 55-row fixture, confirmed (PENDING). */
  async function confirmed() {
    const owner = await dataset();
    const imp = await validated(owner);
    await owner.agent.post(`${imp.url}/confirm`).expect(202);
    return { ...owner, ...imp };
  }

  const get = (id: string) => t.prisma.import.findUniqueOrThrow({ where: { id } });

  /** No duplicate (importId, rowNumber), and Dataset.recordCount equals count(*) of its records. */
  async function assertConsistent(datasetId: string) {
    const recs = await t.prisma.record.findMany({ where: { datasetId }, select: { importId: true, rowNumber: true } });
    expect(new Set(recs.map((r) => `${r.importId}/${r.rowNumber}`)).size).toBe(recs.length);
    const ds = await t.prisma.dataset.findUniqueOrThrow({ where: { id: datasetId } });
    expect(ds.recordCount).toBe(recs.length);
    return recs.length;
  }

  const runJob = (id: string, attemptsMade = 0, attempts = config.importJobAttempts, name = "run", seq = 1) =>
    ({ name, data: name === "run" ? { importId: id, seq } : { importId: id }, attemptsMade, opts: { attempts } }) as unknown as Job<ImportJobData>;

  /** PUT the dataset's fields with `name` changed to `type`. */
  async function retypeName(owner: { agent: TestAgent; orgId: string; datasetId: string }, type: string) {
    const dsUrl = `/api/orgs/${owner.orgId}/datasets/${owner.datasetId}`;
    const ds = (await owner.agent.get(dsUrl).expect(200)).body;
    const current = ds.fields as { id: string; key: string; label: string; type: string; required: boolean; unique: boolean }[];
    const next = current.map(({ id, key, label, type: ty, required, unique }) => ({ id, key, label, required, unique, type: key === "name" ? type : ty }));
    return owner.agent.put(`${dsUrl}/fields`).send({ fields: next, version: ds.version });
  }

  it("imports valid rows and records final counts (through the processor)", async () => {
    const { id, datasetId } = await confirmed();
    expect(await get(id)).toMatchObject({ status: "PENDING", importRunSeq: 1, processedRows: 0 });
    await createProcessor(deps)(runJob(id));

    const imp = await get(id);
    expect(imp).toMatchObject({ status: "COMPLETED_WITH_ERRORS", successCount: VALID, failedCount: 3, processedRows: 55, checkpointRow: 56 });
    expect(imp.successCount + imp.failedCount).toBe(imp.rowCount);
    expect(imp.startedAt).toBeInstanceOf(Date);
    expect(imp.finishedAt).toBeInstanceOf(Date);
    expect(await assertConsistent(datasetId)).toBe(VALID);
    expect(await t.prisma.recordUniqueValue.count({ where: { datasetId } })).toBe(VALID);
    // Rows with VALIDATION errors were skipped, not re-reported.
    expect(await t.prisma.importRowError.count({ where: { importId: id, phase: "IMPORT" } })).toBe(0);
    const recs = await t.prisma.record.findMany({ where: { importId: id }, orderBy: { rowNumber: "asc" } });
    expect(recs.map((r) => r.rowNumber)).not.toContain(5);
    expect(recs.map((r) => r.rowNumber)).not.toContain(22);
    expect(recs.map((r) => r.rowNumber)).not.toContain(42);
    expect(recs[0].data).toEqual({ email: "u0@x.com", name: "N0", constructor: "c0" });
    expect(Object.keys(recs[0].data as object).sort()).toEqual(["constructor", "email", "name"]);
  });

  it("idempotency: a failure after batch 2 resumes from the checkpoint without duplicates", async () => {
    const { id, datasetId } = await confirmed();
    const boom = (i: number) => {
      if (i === 2) throw new Error("boom");
    };
    await expect(runImport(id, { ...deps, hooks: { afterBatchCommit: boom } })).rejects.toThrow("boom");
    expect(await get(id)).toMatchObject({ status: "PROCESSING", checkpointRow: 21, processedRows: 20, successCount: 19 });
    expect(await assertConsistent(datasetId)).toBe(19);

    await runImport(id, deps);
    expect(await get(id)).toMatchObject({ status: "COMPLETED_WITH_ERRORS", successCount: VALID, failedCount: 3, processedRows: 55 });
    expect(await assertConsistent(datasetId)).toBe(VALID);
    expect(await t.prisma.importRowError.count({ where: { importId: id, phase: "IMPORT" } })).toBe(0);
  });

  it("a statement failing inside a batch rolls the whole batch back; the retry completes it", async () => {
    const { id, datasetId } = await confirmed();
    // Fails the unique-value insert of batch 4 (rows 32-41), after its records were inserted in the same transaction.
    await t.prisma.$executeRawUnsafe(`CREATE FUNCTION test_boom() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.value = 'u30@x.com' THEN RAISE EXCEPTION 'boom'; END IF; RETURN NEW; END $$`);
    await t.prisma.$executeRawUnsafe(`CREATE TRIGGER test_boom BEFORE INSERT ON "RecordUniqueValue" FOR EACH ROW EXECUTE FUNCTION test_boom()`);
    try {
      await expect(runImport(id, deps)).rejects.toThrow();
    } finally {
      await t.prisma.$executeRawUnsafe(`DROP TRIGGER test_boom ON "RecordUniqueValue"`);
      await t.prisma.$executeRawUnsafe(`DROP FUNCTION test_boom()`);
    }
    expect(await get(id)).toMatchObject({ status: "PROCESSING", checkpointRow: 31, processedRows: 30, successCount: 28 });
    expect(await assertConsistent(datasetId)).toBe(28);

    await runImport(id, deps);
    expect(await get(id)).toMatchObject({ status: "COMPLETED_WITH_ERRORS", successCount: VALID, failedCount: 3, processedRows: 55 });
    expect(await assertConsistent(datasetId)).toBe(VALID);
  });

  it("a connection killed inside a batch fails the batch without crashing the process; the retry completes it", async () => {
    const { id, datasetId } = await confirmed();
    // The server ends the job's own session (FATAL) during batch 4: pg emits "error" on the checked-out client.
    await t.prisma.$executeRawUnsafe(`CREATE FUNCTION test_kill() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.value = 'u30@x.com' THEN PERFORM pg_terminate_backend(pg_backend_pid()); END IF; RETURN NEW; END $$`);
    await t.prisma.$executeRawUnsafe(`CREATE TRIGGER test_kill BEFORE INSERT ON "RecordUniqueValue" FOR EACH ROW EXECUTE FUNCTION test_kill()`);
    try {
      await expect(runImport(id, deps)).rejects.toThrow();
    } finally {
      await t.prisma.$executeRawUnsafe(`DROP TRIGGER test_kill ON "RecordUniqueValue"`);
      await t.prisma.$executeRawUnsafe(`DROP FUNCTION test_kill()`);
    }
    expect(await get(id)).toMatchObject({ status: "PROCESSING", checkpointRow: 31, successCount: 28 });

    await runImport(id, deps);
    expect(await get(id)).toMatchObject({ status: "COMPLETED_WITH_ERRORS", successCount: VALID, failedCount: 3, processedRows: 55 });
    expect(await assertConsistent(datasetId)).toBe(VALID);
  });

  it("resume rebuilds the in-file duplicate sets: a duplicate after the checkpoint of an invalid row before it is still skipped", async () => {
    const owner = await dataset();
    // Row 4 (batch 1) claims d@x.com but is invalid (empty name), so it is never inserted. Row 17 (batch 2)
    // repeats d@x.com: DUPLICATE_IN_FILE at validation, so the import must skip it after resuming at row 11 too.
    const lines = Array.from({ length: 20 }, (_, i) => (i === 2 ? line(i, "d@x.com", "") : i === 15 ? line(i, "d@x.com") : line(i)));
    const { id, url } = await validated(owner, csv(lines));
    expect(await get(id)).toMatchObject({ validRows: 18, invalidRows: 2 });
    await owner.agent.post(`${url}/confirm`).expect(202);
    await expect(runImport(id, { ...deps, hooks: { afterBatchCommit: (i) => { if (i === 1) throw new Error("stop"); } } })).rejects.toThrow("stop");
    expect((await get(id)).checkpointRow).toBe(11);

    await runImport(id, deps);
    expect(await get(id)).toMatchObject({ status: "COMPLETED_WITH_ERRORS", successCount: 18, failedCount: 2, processedRows: 20 });
    expect(await t.prisma.importRowError.count({ where: { importId: id, phase: "IMPORT" } })).toBe(0);
    expect(await t.prisma.record.count({ where: { importId: id, rowNumber: 17 } })).toBe(0);
    expect(await assertConsistent(owner.datasetId)).toBe(18);
  });

  it("an overlapping run of the same import stops at its next batch instead of re-writing the other run's rows", async () => {
    const { id, datasetId } = await confirmed();
    // Outer run holds after batch 1 (checkpoint 11) while an inner run commits batch 2 (checkpoint 21) and stops.
    const inner = (j: number) => {
      if (j === 1) throw new Error("inner stop");
    };
    const outer = async (i: number) => {
      if (i === 1) await expect(runImport(id, { ...deps, hooks: { afterBatchCommit: inner } })).rejects.toThrow("inner stop");
    };
    await runImport(id, { ...deps, hooks: { afterBatchCommit: outer } });
    expect(await get(id)).toMatchObject({ status: "PROCESSING", checkpointRow: 21, successCount: 19, failedCount: 1 });

    await runImport(id, deps);
    const imp = await get(id);
    expect(imp).toMatchObject({ status: "COMPLETED_WITH_ERRORS", successCount: VALID, failedCount: 3, processedRows: 55 });
    expect(imp.successCount + imp.failedCount).toBe(imp.rowCount);
    expect(await t.prisma.importRowError.count({ where: { importId: id, phase: "IMPORT" } })).toBe(0);
    expect(await assertConsistent(datasetId)).toBe(VALID);
  });

  it("a cancel requested before the final failure ends CANCELLED, not FAILED", async () => {
    const { id, agent, url, datasetId } = await confirmed();
    const cancelThenFail = async (i: number) => {
      if (i !== 1) return;
      await agent.post(`${url}/cancel`).expect(200);
      throw new Error("db gone");
    };
    await expect(runImport(id, { ...deps, hooks: { afterBatchCommit: cancelThenFail } })).rejects.toThrow("db gone");
    await handleFailedJob(runJob(id, config.importJobAttempts), new Error("db gone"), deps);
    const imp = await get(id);
    expect(imp.status).toBe("CANCELLED");
    expect(imp.finishedAt).toBeInstanceOf(Date);
    expect(await assertConsistent(datasetId)).toBe(9);
  });

  it("retry clears a stale cancelRequestedAt, so the resumed run completes", async () => {
    const { id, agent, url, datasetId } = await confirmed();
    await expect(runImport(id, { ...deps, hooks: { afterBatchCommit: (i) => { if (i === 1) throw new Error("x"); } } })).rejects.toThrow();
    // A FAILED import that still carries a cancel request from its last run.
    await t.prisma.import.update({ where: { id }, data: { status: "FAILED", cancelRequestedAt: new Date(), finishedAt: new Date() } });
    await agent.post(`${url}/retry`).expect(202);
    expect((await get(id)).cancelRequestedAt).toBeNull();
    await runImport(id, deps);
    expect(await get(id)).toMatchObject({ status: "COMPLETED_WITH_ERRORS", successCount: VALID });
    expect(await assertConsistent(datasetId)).toBe(VALID);
  });

  it("a FAILED import locks the schema; cancel discards it (CANCELLED, finishedAt kept) and releases the lock", async () => {
    const owner = await dataset();
    const { id, url } = await validated(owner);
    const finishedAt = new Date("2026-12-01T00:00:00Z");
    await t.prisma.import.update({ where: { id }, data: { status: "FAILED", finishedAt } });
    const locked = await retypeName(owner, "NUMBER");
    expect([locked.status, locked.body.code]).toEqual([409, "SCHEMA_LOCKED"]);
    expect((await owner.agent.post(`${url}/cancel`).expect(200)).body).toEqual({ id, status: "CANCELLED" });
    expect(await get(id)).toMatchObject({ status: "CANCELLED", finishedAt });
    expect((await retypeName(owner, "NUMBER")).status).toBe(200);
  });

  it("cancel on a FAILED import with no finishedAt sets it", async () => {
    const owner = await dataset();
    const { id, url } = await validated(owner);
    await t.prisma.import.update({ where: { id }, data: { status: "FAILED", finishedAt: null } });
    await owner.agent.post(`${url}/cancel`).expect(200);
    expect((await get(id)).finishedAt).toBeInstanceOf(Date);
  });

  it("manual retry from FAILED: the failed handler sets FAILED, POST retry enqueues seq 2, the run resumes", async () => {
    const { id, datasetId, agent, url } = await confirmed();
    const err = new Error("connect ECONNREFUSED 10.0.0.5:5432");
    await expect(runImport(id, { ...deps, hooks: { afterBatchCommit: (i) => { if (i === 2) throw err; } } })).rejects.toThrow();
    await handleFailedJob(runJob(id, config.importJobAttempts), err, deps);
    const failed = await get(id);
    expect(failed.status).toBe("FAILED");
    expect(failed.lastError).toEqual(expect.any(String));
    expect(failed.lastError).not.toContain("10.0.0.5");

    expect((await agent.post(`${url}/retry`).expect(202)).body).toEqual({ id, status: "PENDING" });
    expect(await get(id)).toMatchObject({ status: "PENDING", importRunSeq: 2, lastError: null, finishedAt: null, checkpointRow: 21 });
    const jobs = await queue.getJobs(["waiting"]);
    expect(jobs.map((j) => j.id).sort()).toEqual([`import.${id}.run.1`, `import.${id}.run.2`]);

    await runImport(id, deps);
    expect(await get(id)).toMatchObject({ status: "COMPLETED_WITH_ERRORS", successCount: VALID, failedCount: 3 });
    expect(await assertConsistent(datasetId)).toBe(VALID);
  });

  it("cancel during PROCESSING stops at the next batch boundary", async () => {
    const { id, datasetId, agent, url } = await confirmed();
    const cancel = async (i: number) => {
      if (i === 1) expect((await agent.post(`${url}/cancel`).expect(200)).body).toEqual({ id, status: "PROCESSING" });
    };
    await runImport(id, { ...deps, hooks: { afterBatchCommit: cancel } });
    const imp = await get(id);
    expect(imp.status).toBe("CANCELLED");
    expect(imp.finishedAt).toBeInstanceOf(Date);
    expect(imp.cancelRequestedAt).toBeInstanceOf(Date);
    expect(await assertConsistent(datasetId)).toBe(9); // batch 1 only: rows 2-11 less row 5
  });

  it("cancel PENDING removes the job and a late run does nothing", async () => {
    const { id, agent, url, datasetId } = await confirmed();
    expect(await queue.getJobs(["waiting"])).toHaveLength(1);
    expect((await agent.post(`${url}/cancel`).expect(200)).body).toEqual({ id, status: "CANCELLED" });
    expect(await queue.getJobs(["waiting", "delayed", "prioritized"])).toHaveLength(0);
    expect((await get(id)).finishedAt).toBeInstanceOf(Date);
    await runImport(id, deps);
    expect((await get(id)).status).toBe("CANCELLED");
    expect(await assertConsistent(datasetId)).toBe(0);
  });

  it("save-time clash: the second import gets IMPORT-phase UNIQUE_VIOLATIONs, no duplicate unique values", async () => {
    const owner = await dataset();
    const a = await validated(owner, csv(Array.from({ length: 10 }, (_, i) => line(i)))); // u0..u9
    const b = await validated(owner, csv(Array.from({ length: 10 }, (_, i) => line(i + 5)))); // u5..u14
    await owner.agent.post(`${a.url}/confirm`).expect(202);
    await owner.agent.post(`${b.url}/confirm`).expect(202);
    await runImport(a.id, deps);
    await runImport(b.id, deps);

    expect(await get(a.id)).toMatchObject({ status: "COMPLETED", successCount: 10, failedCount: 0 });
    expect(await get(b.id)).toMatchObject({ status: "COMPLETED_WITH_ERRORS", successCount: 5, failedCount: 5 });
    const errs = await t.prisma.importRowError.findMany({ where: { importId: b.id }, orderBy: { rowNumber: "asc" } });
    expect(errs.map((e) => [e.rowNumber, e.errorType, e.phase, e.fieldKey, e.sourceColumn])).toEqual(
      [2, 3, 4, 5, 6].map((r) => [r, "UNIQUE_VIOLATION", "IMPORT", "email", "Email"]),
    );
    expect(errs[0].message).toBe('"u5@x.com" already exists in this dataset'); // reason only
    expect(await assertConsistent(owner.datasetId)).toBe(15);
    expect(await t.prisma.recordUniqueValue.count({ where: { datasetId: owner.datasetId } })).toBe(15);
  });

  it("double confirm: one 202, one 409 INVALID_STATE, exactly one job", async () => {
    const owner = await dataset();
    const { id, url } = await validated(owner);
    const res = (await Promise.all([owner.agent.post(`${url}/confirm`), owner.agent.post(`${url}/confirm`)])).sort((x, y) => x.status - y.status);
    expect(res.map((r) => r.status)).toEqual([202, 409]);
    expect(res[0].body).toEqual({ id, status: "PENDING" });
    expect(res[1].body.code).toBe("INVALID_STATE");
    const jobs = await queue.getJobs(["waiting", "delayed", "prioritized", "active"]);
    expect(jobs.map((j) => j.id)).toEqual([`import.${id}.run.1`]);
    expect(await get(id)).toMatchObject({ status: "PENDING", importRunSeq: 1 });
    expect((await get(id)).queuedAt).toBeInstanceOf(Date);
  });

  it("confirm with no valid rows is 409 NOTHING_TO_IMPORT; confirm of a DRAFT is 409 INVALID_STATE", async () => {
    const owner = await dataset();
    const { id, url } = await validated(owner);
    await t.prisma.import.update({ where: { id }, data: { validRows: 0 } });
    expect((await owner.agent.post(`${url}/confirm`).expect(409)).body.code).toBe("NOTHING_TO_IMPORT");
    await t.prisma.import.update({ where: { id }, data: { status: "DRAFT", validRows: 5 } });
    expect((await owner.agent.post(`${url}/confirm`).expect(409)).body.code).toBe("INVALID_STATE");
    expect(await queue.count()).toBe(0);
  });

  it("retry on non-FAILED is 409; cancel on COMPLETED is 409", async () => {
    const { id, agent, url } = await confirmed();
    expect((await agent.post(`${url}/retry`).expect(409)).body.code).toBe("INVALID_STATE");
    await runImport(id, deps);
    expect((await agent.post(`${url}/cancel`).expect(409)).body.code).toBe("INVALID_STATE");
    expect((await agent.post(`${url}/retry`).expect(409)).body.code).toBe("INVALID_STATE");
  });

  it("a failed enqueue on confirm goes back to VALIDATED, on retry back to FAILED, both 503 QUEUE_UNAVAILABLE", async () => {
    const owner = await dataset();
    const { id, url } = await validated(owner);
    vi.spyOn(t.app.get(ImportQueue), "enqueueRun").mockRejectedValue(new Error("redis down"));
    expect((await owner.agent.post(`${url}/confirm`).expect(503)).body.code).toBe("QUEUE_UNAVAILABLE");
    // Every field the transition changed is restored, processedRows (55, from validation) included.
    expect(await get(id)).toMatchObject({ status: "VALIDATED", lastError: expect.any(String), queuedAt: null, processedRows: 55 });

    const finishedAt = new Date("2026-12-01T00:00:00Z");
    const queuedAt = new Date("2026-11-30T00:00:00Z");
    const cancelRequestedAt = new Date("2026-11-30T12:00:00Z");
    await t.prisma.import.update({ where: { id }, data: { status: "FAILED", lastError: null, finishedAt, queuedAt, cancelRequestedAt, processedRows: 20 } });
    expect((await owner.agent.post(`${url}/retry`).expect(503)).body.code).toBe("QUEUE_UNAVAILABLE");
    expect(await get(id)).toMatchObject({ status: "FAILED", lastError: expect.any(String), finishedAt, queuedAt, cancelRequestedAt, processedRows: 20 });
  });

  it("a field type change while VALIDATED is refused, so the validation cannot go stale before confirm", async () => {
    const owner = await dataset();
    const { url } = await validated(owner);
    const dsUrl = `/api/orgs/${owner.orgId}/datasets/${owner.datasetId}`;
    const ds = (await owner.agent.get(dsUrl).expect(200)).body;
    const current = ds.fields as { id: string; key: string; label: string; type: string; required: boolean; unique: boolean }[];
    const next = current.map(({ id, key, label, type, required, unique }) => ({ id, key, label, required, unique, type: key === "name" ? "NUMBER" : type }));
    expect((await owner.agent.put(`${dsUrl}/fields`).send({ fields: next, version: ds.version }).expect(409)).body.code).toBe("SCHEMA_LOCKED");
    await owner.agent.post(`${url}/confirm`).expect(202);
  });

  it("confirm, cancel and retry: another org is 404, no session is 401", async () => {
    const owner = await dataset();
    const { id, url } = await validated(owner);
    const other = await registerUser(t.app);
    const { default: request } = await import("supertest");
    for (const action of ["confirm", "cancel", "retry"]) {
      expect((await other.agent.post(`/api/orgs/${other.orgId}/imports/${id}/${action}`).expect(404)).body.code).toBe("NOT_FOUND");
      await other.agent.post(`${url}/${action}`).expect(404);
      await request(t.app.getHttpServer()).post(`${url}/${action}`).expect(401);
    }
    expect((await get(id)).status).toBe("VALIDATED");
  });

  describe("failed handler", () => {
    it("run job: earlier attempts leave PROCESSING; the final attempt sets FAILED with a generic lastError", async () => {
      const { id } = await confirmed();
      await t.prisma.import.update({ where: { id }, data: { status: "PROCESSING" } });
      await handleFailedJob(runJob(id, 1), new Error("secret detail"), deps);
      expect((await get(id)).status).toBe("PROCESSING");
      await handleFailedJob(runJob(id, 3), new Error("secret detail"), deps);
      const imp = await get(id);
      expect(imp.status).toBe("FAILED");
      expect(imp.finishedAt).toBeInstanceOf(Date);
      expect(imp.lastError).not.toContain("secret");
    });

    it("run job that stalled into failed (UnrecoverableError, attempts left) is FAILED; CsvFormatError text is shown", async () => {
      const { id } = await confirmed();
      await handleFailedJob(runJob(id, 0), new UnrecoverableError("job stalled more than allowable limit"), deps);
      expect((await get(id)).status).toBe("FAILED");
      await t.prisma.import.update({ where: { id }, data: { status: "PROCESSING" } });
      await handleFailedJob(runJob(id, 3), new CsvFormatError("The file is not UTF-8 text"), deps);
      expect(await get(id)).toMatchObject({ status: "FAILED", lastError: "The file is not UTF-8 text" });
    });

    it("run job: a stale job (an older run seq) does not fail the newer run", async () => {
      const { id } = await confirmed();
      await t.prisma.import.update({ where: { id }, data: { status: "PROCESSING", importRunSeq: 2 } });
      await handleFailedJob(runJob(id, 3, 3, "run", 1), new Error("x"), deps);
      expect((await get(id)).status).toBe("PROCESSING");
      await handleFailedJob(runJob(id, 3, 3, "run", 2), new Error("x"), deps);
      expect((await get(id)).status).toBe("FAILED");
    });

    it("run job: a CANCELLED or COMPLETED import is left alone", async () => {
      const { id } = await confirmed();
      await t.prisma.import.update({ where: { id }, data: { status: "CANCELLED" } });
      await handleFailedJob(runJob(id, 3), new Error("x"), deps);
      expect(await get(id)).toMatchObject({ status: "CANCELLED", lastError: null });
    });

    it("validate job: a VALIDATING import (worker crash) goes back to DRAFT without its partial errors", async () => {
      const owner = await dataset();
      const up = await owner.agent.post(`/api/orgs/${owner.orgId}/imports`).field("datasetId", owner.datasetId).attach("file", Buffer.from(csv(ROWS)), "p.csv").expect(201);
      const id = up.body.id as string;
      await t.prisma.import.update({ where: { id }, data: { status: "VALIDATING" } });
      await t.prisma.importRowError.create({ data: { importId: id, rowNumber: 2, errorType: "INVALID_EMAIL", message: "x", phase: "VALIDATION" } });
      await handleFailedJob(runJob(id, 1, 1, "validate"), new Error("job stalled more than allowable limit"), deps);
      const imp = await get(id);
      expect(imp.status).toBe("DRAFT");
      expect(imp.lastError).toEqual(expect.any(String));
      expect(imp.lastError).not.toContain("stalled");
      expect(await t.prisma.importRowError.count({ where: { importId: id } })).toBe(0);
    });

    it("validate job: an import runValidation already reset (DRAFT) keeps its lastError", async () => {
      const owner = await dataset();
      const { id } = await validated(owner);
      await t.prisma.import.update({ where: { id }, data: { status: "DRAFT", lastError: "The file is not UTF-8 text" } });
      await handleFailedJob(runJob(id, 1, 1, "validate"), new Error("x"), deps);
      expect(await get(id)).toMatchObject({ status: "DRAFT", lastError: "The file is not UTF-8 text" });
    });
  });

  it.runIf(process.env.PERF)("perf: 100k rows at the default batch size", async () => {
    config.importBatchSize = savedBatch;
    const saved = config.importMaxFileBytes;
    config.importMaxFileBytes = 50 * 1024 * 1024;
    try {
      const owner = await dataset();
      const { id, url } = await validated(owner, csv(Array.from({ length: 100_000 }, (_, i) => line(i))));
      await owner.agent.post(`${url}/confirm`).expect(202);
      const start = performance.now();
      await runImport(id, deps);
      console.log(`PERF import 100k rows, batch ${config.importBatchSize}: ${Math.round(performance.now() - start)} ms`);
      expect(await get(id)).toMatchObject({ status: "COMPLETED", successCount: 100_000 });
      expect(await assertConsistent(owner.datasetId)).toBe(100_000);
    } finally {
      config.importBatchSize = 10;
      config.importMaxFileBytes = saved;
    }
  }, 180_000);
});
