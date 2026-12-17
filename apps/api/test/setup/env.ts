// Runs before any spec imports app code: point the app at the test infra.
import { beforeAll } from "vitest";
import "../../src/env";

for (const [test, app] of [
  ["TEST_DATABASE_URL", "DATABASE_URL"],
  ["TEST_REDIS_URL", "REDIS_URL"],
  ["TEST_S3_BUCKET", "S3_BUCKET"],
] as const) {
  const value = process.env[test];
  if (!value) throw new Error(`${test} is not set (see .env.example)`);
  process.env[app] = value;
}

// Specs register many users from one IP and reuse one user for many uploads and invites; the throttling tests lower these again on their own app.
// Dynamic import so config reads the env set above.
beforeAll(async () => {
  const { config } = await import("../../src/config");
  config.authRateLimit = 10_000;
  config.authIpRateLimit = 10_000;
  config.uploadRateLimit = 10_000;
  config.inviteRateLimit = 10_000;
});
