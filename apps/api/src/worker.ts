import "reflect-metadata";
import "./env";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { Worker } from "bullmq";
import IORedis from "ioredis";
import { AppModule } from "./app.module";

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(AppModule);
  app.enableShutdownHooks();

  const log = new Logger("Worker");
  const connection = new IORedis(process.env.REDIS_URL ?? "redis://localhost:6379", {
    maxRetriesPerRequest: null, // required by BullMQ workers
  });
  // no-op processor: the import pipeline lands here later
  const worker = new Worker("imports", async () => undefined, { connection });
  await worker.waitUntilReady();
  log.log("Worker ready on queue 'imports'");

  const stop = async () => {
    await worker.close();
    await connection.quit();
    await app.close();
  };
  process.once("SIGINT", () => void stop());
  process.once("SIGTERM", () => void stop());
}

void bootstrap();
