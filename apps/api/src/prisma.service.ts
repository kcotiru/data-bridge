import { Global, Injectable, Module, OnModuleDestroy } from "@nestjs/common";
import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "./config";
import { PrismaClient } from "./generated/prisma/client";

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({ adapter: new PrismaPg({ connectionString: config.databaseUrl }) });
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}

// Global so every feature module shares one PrismaService (one connection pool).
@Global()
@Module({ providers: [PrismaService], exports: [PrismaService] })
export class PrismaModule {}
