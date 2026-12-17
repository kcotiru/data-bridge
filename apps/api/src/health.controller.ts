import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import { Public } from "./auth/decorators";
import { PrismaService } from "./prisma.service";

@Public()
@Controller("health")
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async check() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return { status: "ok" };
    } catch {
      throw new ServiceUnavailableException({ code: "DB_DOWN", message: "Database unavailable" });
    }
  }
}
