import { defineConfig } from "prisma/config";

try {
  process.loadEnvFile("../../.env");
} catch {
  // no .env (CI, Docker): the variables come from the environment
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations", seed: "tsx prisma/seed.ts" },
  datasource: { url: process.env.DATABASE_URL },
});
