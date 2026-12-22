import { Global, Injectable, Module, OnModuleDestroy } from "@nestjs/common";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { config } from "./config";
import { PrismaClient } from "./generated/prisma/client";

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  /** The adapter's pool, shared with the one hot path that skips the Prisma client: the import job's batch commit. */
  readonly pool: Pool;

  constructor() {
    const pool = new Pool({ connectionString: config.databaseUrl });
    super({ adapter: new PrismaPg(pool) });
    this.pool = pool;
  }

  async onModuleDestroy() {
    await this.$disconnect();
    await this.pool.end(); // an external pool outlives $disconnect
  }
}

// Global so every feature module shares one PrismaService (one connection pool).
@Global()
@Module({ providers: [PrismaService], exports: [PrismaService] })
export class PrismaModule {}
