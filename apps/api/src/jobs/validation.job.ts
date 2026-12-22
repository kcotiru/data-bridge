import type { Readable } from "node:stream";
import { Logger } from "@nestjs/common";
import type { config as appConfig } from "../config";
import { Prisma } from "../generated/prisma/client";
import { importConfigSchema } from "../imports/config.schema";
import { CsvFormatError, readCsv } from "../pipeline/csv";
import { normalizeUnique } from "../pipeline/normalize";
import { processRow } from "../pipeline/process-row";
import { show } from "../pipeline/transforms";
import type { RowError } from "../pipeline/types";
import type { PrismaService } from "../prisma.service";
import type { StorageService } from "../storage/storage.service";

export type JobDeps = { prisma: PrismaService; storage: StorageService; config: typeof appConfig };

const CHUNK_ROWS = 1000;
export const VALIDATION_FAILED = "Validation could not finish. Run it again.";
const log = new Logger("ValidationJob");

/**
 * Which of `items` already exist in RecordUniqueValue, as fieldId -> values. One statement for all unique fields:
 * a primary-key index-only scan per field, one array parameter each. Measured per 1,000 values: Prisma's `in`
 * (a parameter per value) 50 ms, an unnest join 44 ms, `= ANY` 2-7 ms. OR-ing the fields instead makes Postgres
 * seq-scan the table. Shared by the validation and import jobs so the measured shape cannot drift.
 */
export async function takenValues(
  db: { $queryRaw<T>(query: TemplateStringsArray, ...values: Prisma.Sql[]): PromiseLike<T> }, // Prisma, or the import job's pg client
  datasetId: string,
  items: Iterable<{ fieldId: string; value: string }>,
): Promise<Map<string, Set<string>>> {
  const byField = new Map<string, string[]>();
  for (const { fieldId, value } of items) {
    const list = byField.get(fieldId);
    if (list) list.push(value);
    else byField.set(fieldId, [value]);
  }
  const taken = new Map<string, Set<string>>();
  if (byField.size === 0) return taken;
  const perField = [...byField].map(
    ([fieldId, values]) =>
      Prisma.sql`SELECT "fieldId", value FROM "RecordUniqueValue" WHERE "datasetId" = ${datasetId} AND "fieldId" = ${fieldId} AND value = ANY(${values}::text[])`,
  );
  const hits = await db.$queryRaw<{ fieldId: string; value: string }[]>`${Prisma.join(perField, " UNION ALL ")}`;
  for (const h of hits) taken.set(h.fieldId, (taken.get(h.fieldId) ?? new Set()).add(h.value));
  return taken;
}

/** First occurrence of a unique value in the file, still to be checked against RecordUniqueValue. */
type Check = { rowErrors: RowError[]; base: Omit<RowError, "errorType" | "message">; fieldId: string; value: string; shown: string };

/**
 * Spec section 9 "Validation job": VALIDATING -> VALIDATED. Streams the file and holds one 1,000-row chunk
 * (its errors and pending unique checks) at a time. The only state that grows is the in-file duplicate Set:
 * at most one normalized value (<= 512 chars) per row per unique field.
 * Stops quietly if the import is deleted, no longer VALIDATING, or re-validated since this job was queued (seq is
 * not its importRunSeq; undefined for jobs queued before seq existed). On any failure goes back to DRAFT and rethrows.
 */
export async function runValidation(importId: string, { prisma, storage }: JobDeps, seq?: number): Promise<void> {
  const imp = await prisma.import.findUnique({
    where: { id: importId },
    select: {
      status: true,
      importRunSeq: true,
      fileKey: true,
      headers: true,
      config: true,
      datasetId: true,
      dataset: { select: { fields: { select: { id: true, key: true, label: true, type: true, required: true, unique: true }, orderBy: { position: "asc" } } } },
    },
  });
  if (!imp || imp.status !== "VALIDATING") return; // deleted draft, or a stale/repeated job
  if (seq !== undefined && imp.importRunSeq !== seq) {
    log.log(`Validate job for import ${importId} is from attempt ${seq}, the import is on ${imp.importRunSeq}: skipped`);
    return;
  }

  let body: Readable | undefined;
  try {
    const cfg = importConfigSchema.parse(imp.config);
    const fields = imp.dataset.fields;
    const unique = fields.filter((f) => f.unique);
    const sourceOf = new Map(cfg.mappings.map((m) => [m.fieldKey, m.sourceColumn]));
    // Keyed by field id and normalized value only: keys and headers are user input, so no plain objects.
    // ponytail: in-memory. The real bound is the upload cap (importMaxFileBytes, 20 MiB): the Set cannot hold more
    // text than the file has, and measured 18-27 MiB retained near that cap. Move to a temp table if the cap grows a lot.
    const seen = new Map(unique.map((f) => [f.id, new Set<string>()]));

    let chunk: RowError[][] = [];
    let checks: Check[] = [];
    let processed = 0;
    let invalid = 0;

    /** Commits the chunk; false if the import is gone or no longer VALIDATING. */
    const flush = async (): Promise<boolean> => {
      if (checks.length > 0) {
        const taken = await takenValues(prisma, imp.datasetId, checks);
        for (const c of checks) {
          if (taken.get(c.fieldId)?.has(c.value)) c.rowErrors.push({ ...c.base, errorType: "UNIQUE_VIOLATION", message: `${c.shown} already exists in this dataset` });
        }
      }
      processed += chunk.length;
      invalid += chunk.filter((e) => e.length > 0).length;
      const errors = chunk.flat();
      chunk = [];
      checks = [];
      // The status-guarded update doubles as the "still exists" check and row-locks the import, so a delete
      // waits for this commit (or wins first and the update sees no row).
      return prisma.$transaction(async (tx) => {
        const { count } = await tx.import.updateMany({ where: { id: importId, status: "VALIDATING" }, data: { processedRows: processed } });
        if (count === 0) return false;
        if (errors.length > 0) await tx.importRowError.createMany({ data: errors.map((e) => ({ ...e, importId, phase: "VALIDATION" as const })) });
        return true;
      });
    };

    await prisma.importRowError.deleteMany({ where: { importId, phase: "VALIDATION" } });
    body = await storage.getStream(imp.fileKey);
    for await (const { rowNumber, cells } of readCsv(body).rows) {
      const { values, errors } = processRow(cells, rowNumber, imp.headers, cfg, fields);
      for (const f of unique) {
        const v = values[f.key]; // absent when the field failed: nothing to compare
        const n = v === undefined ? null : normalizeUnique(f.type, v);
        if (n === null) continue; // empty values never take part
        const base = { rowNumber, sourceColumn: sourceOf.get(f.key) ?? null, fieldKey: f.key };
        const set = seen.get(f.id)!;
        if (set.has(n)) errors.push({ ...base, errorType: "DUPLICATE_IN_FILE", message: `${show(v)} appears more than once in the file` });
        else {
          set.add(n);
          checks.push({ rowErrors: errors, base, fieldId: f.id, value: n, shown: show(v) });
        }
      }
      chunk.push(errors);
      if (chunk.length === CHUNK_ROWS && !(await flush())) return;
    }
    if (!(await flush())) return;

    await prisma.import.updateMany({
      where: { id: importId, status: "VALIDATING" },
      data: { status: "VALIDATED", validRows: processed - invalid, invalidRows: invalid, processedRows: processed, validatedAt: new Date(), lastError: null },
    });
  } catch (e) {
    log.error(`Validation of import ${importId} failed`, e instanceof Error ? e.stack : String(e));
    // Back to DRAFT without partial results. The user sees lastError, so only file problems are shown as they are.
    const lastError = e instanceof CsvFormatError ? e.message : VALIDATION_FAILED;
    await prisma
      .$transaction([
        prisma.import.updateMany({ where: { id: importId, status: "VALIDATING" }, data: { status: "DRAFT", lastError } }),
        prisma.importRowError.deleteMany({ where: { importId, phase: "VALIDATION" } }),
      ])
      .catch((err: unknown) => log.error(`Could not reset import ${importId} to DRAFT`, err instanceof Error ? err.stack : String(err)));
    throw e;
  } finally {
    body?.destroy(); // an early stop aborts the S3 GET
  }
}
