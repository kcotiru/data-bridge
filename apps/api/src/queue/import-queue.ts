import { Injectable, type OnModuleDestroy } from "@nestjs/common";
import { Queue } from "bullmq";
import IORedis from "ioredis";
import { config } from "../config";

export const QUEUE_NAME = "imports";
/** seq: the importRunSeq the job was enqueued for (validate and run jobs); a job whose seq is no longer current exits. */
export type ImportJobData = { importId: string; seq?: number };

// BullMQ 6 rejects a custom jobId with ":" unless it has exactly three parts, so the spec's
// "import:<id>:run:<n>" is spelled with dots.
const runJobId = (importId: string, seq: number) => `import.${importId}.run.${seq}`;

/** Producer side of the `imports` queue. The API only enqueues; worker.ts is the only consumer. */
@Injectable()
export class ImportQueue implements OnModuleDestroy {
  // Bounded commands: a Redis outage fails the request in seconds instead of hanging on retries.
  private readonly connection = new IORedis(config.redisUrl, { maxRetriesPerRequest: 1, connectTimeout: 5_000, commandTimeout: 5_000 });
  private readonly queue = new Queue<ImportJobData>(QUEUE_NAME, { connection: this.connection });

  async enqueueValidate(importId: string, seq: number): Promise<void> {
    await this.queue.add("validate", { importId, seq }, { jobId: `import.${importId}.validate.${Date.now()}`, attempts: 1 });
  }

  async enqueueRun(importId: string, seq: number): Promise<void> {
    await this.queue.add(
      "run",
      { importId, seq },
      { jobId: runJobId(importId, seq), attempts: config.importJobAttempts, backoff: { type: "exponential", delay: config.importJobBackoffMs } },
    );
  }

  /** True if the job was still waiting (or delayed) and is now removed; false if absent or already running. */
  async removeRun(importId: string, seq: number): Promise<boolean> {
    // The state check decides the result: remove() also deletes completed or failed jobs and returns 1 for them,
    // so without it a finished job would count as removed. remove() still refuses a job a worker has locked.
    const job = await this.queue.getJob(runJobId(importId, seq));
    if (!job || !["waiting", "delayed", "prioritized"].includes(await job.getState())) return false;
    return (await this.queue.remove(job.id!)) === 1;
  }

  async onModuleDestroy() {
    await this.queue.close();
    await this.connection.quit();
  }
}
