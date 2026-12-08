import { ServiceUnavailableException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { HealthController } from "./health.controller";
import type { PrismaService } from "./prisma.service";

const prisma = (query: () => Promise<unknown>) => ({ $queryRaw: query }) as unknown as PrismaService;

describe("HealthController", () => {
  it("returns ok when the database answers", async () => {
    const controller = new HealthController(prisma(async () => [{ "?column?": 1 }]));
    await expect(controller.check()).resolves.toEqual({ status: "ok" });
  });

  it("returns 503 when the database is down", async () => {
    const controller = new HealthController(
      prisma(async () => {
        throw new Error("connection refused");
      }),
    );
    await expect(controller.check()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
