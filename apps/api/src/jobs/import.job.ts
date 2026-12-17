import type { Readable } from "node:stream";
import { importConfigSchema } from "../imports/config.schema";
import { readCsv } from "../pipeline/csv";
import { normalizeUnique } from "../pipeline/normalize";
import { processRow } from "../pipeline/process-row";
import { show } from "../pipeline/transforms";
import type { RowError, Value } from "../pipeline/types";
import { type JobDeps, takenValues } from "./validation.job";

/** Tests only: runs after each batch commits; batchIndex counts from 1 within this call. */
type Hooks = { afterBatchCommit?: (batchIndex: number) => void | Promise<void> };
type UniqueValue = { fieldId: string; fieldKey: string; value: string; shown: string };
type Row = { rowNumber: number; values: Record<string, Value>; unique: UniqueValue[] };

/**
 * Spec section 9 "Import job": PENDING/PROCESSING -> COMPLETED | COMPLETED_WITH_ERRORS | CANCELLED.
 * Streams the frozen file and re-runs the pipeline. Rows the validation rejected are found again by re-running
 * processRow plus the same in-file duplicate check (first occurrence wins), so ImportRowError is never re-read.
 * Each IMPORT_BATCH_SIZE source rows after checkpointRow commit in one transaction with the counters and the
 * checkpoint, so a retry resumes exactly after the last committed batch. Throws on failure; the worker's
 * failed handler sets FAILED once attempts run out.
 */
export async function runImport(importId: string, { prisma, storage, config, hooks }: JobDeps & { hooks?: Hooks }): Promise<void> {
  const imp = await prisma.import.findUnique({
    where: { id: importId },
    select: {
      status: true,
      orgId: true,
      datasetId: true,
      fileKey: true,
      headers: true,
      config: true,
      checkpointRow: true,
      startedAt: true,
      failedCount: true,
      dataset: { select: { fields: { select: { id: true, key: true, label: true, type: true, required: true, unique: true }, orderBy: { position: "asc" } } } },
    },
  });
  if (!imp || (imp.status !== "PENDING" && imp.status !== "PROCESSING")) return; // cancelled, or a stale job
  const { count } = await prisma.import.updateMany({
    where: { id: importId, status: { in: ["PENDING", "PROCESSING"] } },
    data: { status: "PROCESSING", startedAt: imp.startedAt ?? new Date() },
  });
  if (count === 0) return;

  const cfg = importConfigSchema.parse(imp.config);
  const fields = imp.dataset.fields;
  const unique = fields.filter((f) => f.unique);
  const sourceOf = new Map(cfg.mappings.map((m) => [m.fieldKey, m.sourceColumn]));
  // Same bound as the validation job: at most the file's unique values, and the file is capped at 20 MiB.
  const seen = new Map(unique.map((f) => [f.id, new Set<string>()]));
  let checkpoint = imp.checkpointRow;
  let failed = imp.failedCount;
  let batchIndex = 0;

  /** Commits one batch; false if the import was cancelled or another run moved the checkpoint. */
  const commit = async (rows: Row[], invalid: number, size: number, lastRow: number): Promise<boolean> => {
    const outcome = await prisma.$transaction(
      async (tx) => {
        // Advisory lock first: holding the dataset share lock while waiting for it would deadlock with the
        // recordCount UPDATE of the batch that holds it.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${imp.datasetId}))`;
        const ds = await tx.$queryRaw<unknown[]>`SELECT 1 FROM "Dataset" WHERE id = ${imp.datasetId} AND "orgId" = ${imp.orgId} FOR SHARE`;
        if (ds.length === 0) return "stop" as const;
        const [cur] = await tx.$queryRaw<{ checkpointRow: number; cancelRequestedAt: Date | null; status: string }[]>`
          SELECT "checkpointRow", "cancelRequestedAt", status::text FROM "Import" WHERE id = ${importId} FOR UPDATE`;
        // A moved checkpoint means another run of this import committed past us (an orphan or repeated job): stop.
        if (!cur || cur.status !== "PROCESSING" || cur.checkpointRow !== checkpoint) return "stop" as const;
        if (cur.cancelRequestedAt) {
          await tx.import.update({ where: { id: importId }, data: { status: "CANCELLED", finishedAt: new Date() } });
          return "stop" as const;
        }

        // One lookup per batch, shared with the validation job.
        const taken = await takenValues(tx, imp.datasetId, rows.flatMap((r) => r.unique));
        const errors: RowError[] = [];
        const insert: Row[] = [];
        for (const r of rows) {
          const clashes = r.unique.filter((u) => taken.get(u.fieldId)?.has(u.value));
          const at = { rowNumber: r.rowNumber, errorType: "UNIQUE_VIOLATION" as const };
          if (clashes.length > 0) errors.push(...clashes.map((u) => ({ ...at, sourceColumn: sourceOf.get(u.fieldKey) ?? null, fieldKey: u.fieldKey, message: `${u.shown} already exists in this dataset` })));
          else insert.push(r);
        }
        const clashed = rows.length - insert.length;

        const created =
          insert.length === 0
            ? []
            : await tx.record.createManyAndReturn({
                // A plain copy of processRow's null-prototype values: exactly the field keys, nothing inherited.
                data: insert.map((r) => ({ orgId: imp.orgId, datasetId: imp.datasetId, importId, rowNumber: r.rowNumber, data: { ...r.values } })),
                skipDuplicates: true, // ON CONFLICT DO NOTHING: (importId, rowNumber) is the idempotency key
                select: { id: true, rowNumber: true },
              });
        const recordOf = new Map(created.map((c) => [c.rowNumber, c.id]));
        const values = insert.flatMap((r) => {
          const recordId = recordOf.get(r.rowNumber);
          return recordId ? r.unique.map((u) => ({ datasetId: imp.datasetId, fieldId: u.fieldId, value: u.value, recordId })) : [];
        });
        if (values.length > 0) await tx.recordUniqueValue.createMany({ data: values });
        if (errors.length > 0) await tx.importRowError.createMany({ data: errors.map((e) => ({ ...e, importId, phase: "IMPORT" as const })) });

        const inserted = created.length;
        await tx.import.update({
          where: { id: importId },
          data: {
            successCount: { increment: inserted },
            failedCount: { increment: clashed + invalid },
            processedRows: { increment: size },
            checkpointRow: lastRow,
          },
        });
        // Raw SQL so Dataset.updatedAt does not move.
        if (inserted > 0) await tx.$executeRaw`UPDATE "Dataset" SET "recordCount" = "recordCount" + ${inserted} WHERE id = ${imp.datasetId}`;
        failed += clashed + invalid;
        return "ok" as const;
      },
      // Waiters on the advisory lock queue behind the batches of every other import into this dataset (N-1 batches
      // for N concurrent imports), each a fraction of a second at 500 rows.
      { timeout: 30_000 },
    );
    if (outcome === "stop") return false;
    checkpoint = lastRow;
    await hooks?.afterBatchCommit?.(++batchIndex);
    return true;
  };

  let body: Readable | undefined;
  try {
    body = await storage.getStream(imp.fileKey);
    let rows: Row[] = [];
    let size = 0;
    let invalid = 0;
    let lastRow = checkpoint;
    for await (const { rowNumber, cells } of readCsv(body).rows) {
      // Rows before the checkpoint are committed; they are re-run only to rebuild the in-file duplicate sets.
      if (rowNumber <= checkpoint && unique.length === 0) continue;
      const { values, errors } = processRow(cells, rowNumber, imp.headers, cfg, fields);
      let bad = errors.length > 0;
      const uniqueValues: UniqueValue[] = [];
      for (const f of unique) {
        const v = values[f.key];
        const n = v === undefined ? null : normalizeUnique(f.type, v);
        if (n === null) continue;
        const set = seen.get(f.id)!;
        if (set.has(n)) bad = true;
        else {
          set.add(n);
          uniqueValues.push({ fieldId: f.id, fieldKey: f.key, value: n, shown: show(v) });
        }
      }
      if (rowNumber <= checkpoint) continue;
      size++;
      lastRow = rowNumber;
      if (bad) invalid++;
      else rows.push({ rowNumber, values, unique: uniqueValues });
      if (size === config.importBatchSize) {
        if (!(await commit(rows, invalid, size, lastRow))) return;
        rows = [];
        size = 0;
        invalid = 0;
      }
    }
    if (size > 0 && !(await commit(rows, invalid, size, lastRow))) return;
  } finally {
    body?.destroy();
  }

  await prisma.import.updateMany({
    where: { id: importId, status: "PROCESSING" },
    data: { status: failed === 0 ? "COMPLETED" : "COMPLETED_WITH_ERRORS", finishedAt: new Date() },
  });
}
