// Loads the repo-root .env for local dev. Docker/CI pass real env vars and have no file.
import { resolve } from "node:path";

try {
  process.loadEnvFile(resolve(__dirname, "../../../.env"));
} catch {
  // no .env file
}
