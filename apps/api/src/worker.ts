import "reflect-metadata";
import "./env";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { Worker } from "bullmq";
import IORedis from "ioredis";
import { AppModule } from "./app.module";
import { config } from "./config";
import { createProcessor, handleFailedJob } from "./jobs/processor";
import { PrismaService } from "./prisma.service";
import { QUEUE_NAME } from "./queue/import-queue";
import { StorageService } from "./storage/storage.service";

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(AppModule);
  app.enableShutdownHooks();

  const log = new Logger("Worker");
  const connection = new IORedis(config.redisUrl, {
    maxRetriesPerRequest: null, // required by BullMQ workers
  });
  const deps = { prisma: app.get(PrismaService), storage: app.get(StorageService), config };
  const worker = new Worker(QUEUE_NAME, createProcessor(deps), { connection });
  worker.on("failed", (job, err) => {
    handleFailedJob(job, err, deps).catch((e: unknown) => log.error(`Failed handler for job ${job?.id} threw`, e instanceof Error ? e.stack : String(e)));
  });
  await worker.waitUntilReady();
  log.log(`Worker ready on queue '${QUEUE_NAME}'`);

  const stop = async () => {
    await worker.close();
    await connection.quit();
    await app.close();
  };
  process.once("SIGINT", () => void stop());
  process.once("SIGTERM", () => void stop());
}

void bootstrap();
