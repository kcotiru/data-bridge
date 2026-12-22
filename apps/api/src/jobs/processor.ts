import { Logger } from "@nestjs/common";
import type { Job } from "bullmq";
import type { ImportStatus } from "../generated/prisma/client";
import { CsvFormatError } from "../pipeline/csv";
import type { ImportJobData } from "../queue/import-queue";
import { runImport } from "./import.job";
import { type JobDeps, runValidation, VALIDATION_FAILED } from "./validation.job";

const log = new Logger("Jobs");
const IMPORT_FAILED = "The import stopped before finishing. Retry it to continue from where it stopped.";

/** BullMQ processor for the `imports` queue. */
export function createProcessor(deps: JobDeps): (job: Job<ImportJobData>) => Promise<void> {
  return async (job) => {
    if (job.name === "validate") return runValidation(job.data.importId, deps, job.data.seq);
    if (job.name === "run") return runImport(job.data.importId, deps);
    throw new Error(`Unknown job "${job.name}"`);
  };
}

/**
 * Worker "failed" handler, called after BullMQ has decided whether to retry. It covers what the jobs cannot:
 * a worker crash or a job that stalled too often (BullMQ 6 fails it with an UnrecoverableError, whatever attempts
 * are left). Status-guarded, so an import the job already reset, completed or cancelled is left alone.
 * lastError never carries internal error text, only a CsvFormatError's message.
 */
export async function handleFailedJob(job: Job<ImportJobData> | undefined, err: Error, { prisma }: JobDeps): Promise<void> {
  if (!job) return;
  const final = err.name === "UnrecoverableError" || job.attemptsMade >= (job.opts.attempts ?? 1);
  if (!final) return;
  const id = job.data.importId;
  const shown = err instanceof CsvFormatError ? err.message : undefined;
  if (job.name === "run") {
    // Only this job's run: a stale job from an earlier seq never fails a newer one. A cancel requested before
    // the failure is honoured (CANCELLED), so the request cannot linger on a FAILED import and hit a retry.
    const where = { id, status: { in: ["PENDING", "PROCESSING"] as ImportStatus[] }, importRunSeq: job.data.seq };
    const finishedAt = new Date();
    const cancelled = await prisma.import.updateMany({ where: { ...where, cancelRequestedAt: { not: null } }, data: { status: "CANCELLED", finishedAt } });
    if (cancelled.count === 0) await prisma.import.updateMany({ where, data: { status: "FAILED", lastError: shown ?? IMPORT_FAILED, finishedAt } });
  } else if (job.name === "validate") {
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.import.updateMany({ where: { id, status: "VALIDATING" }, data: { status: "DRAFT", lastError: shown ?? VALIDATION_FAILED } });
      if (count > 0) await tx.importRowError.deleteMany({ where: { importId: id, phase: "VALIDATION" } });
    });
  }
  log.error(`Job ${job.id ?? job.name} for import ${id} failed for good`, err.stack);
}
