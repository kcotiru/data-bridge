import { defineConfig } from "@playwright/test";

// The stack (postgres, redis, minio, api, worker, `next start`) is started outside Playwright: locally by hand, in CI by the e2e job.
export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000", trace: "retain-on-failure" },
});
