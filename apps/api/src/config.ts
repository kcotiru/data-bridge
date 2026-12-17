// Read once at load from process.env (src/env.ts loads .env first). Plain mutable object:
// read fields at call time, never destructure at module load, so tests can override them.
const env = process.env;

function int(name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`${name} must be a positive integer`);
  return n;
}

// The web app's exact origin: the only one allowed to POST the upload straight to the API (CORS + Sec-Fetch-Site).
function webOrigin(): string {
  const raw = env.WEB_ORIGIN || (env.NODE_ENV === "production" ? "" : "http://localhost:3000");
  if (!raw) throw new Error("WEB_ORIGIN is required in production");
  if (!URL.canParse(raw) || new URL(raw).origin !== raw) throw new Error("WEB_ORIGIN must be an origin like https://app.example.com");
  return raw;
}

export const config = {
  webOrigin: webOrigin(),
  // Set when web and api are on different hosts (app.x and api.x), so the session cookie reaches both.
  cookieDomain: env.COOKIE_DOMAIN || undefined,
  importMaxFileBytes: int("IMPORT_MAX_FILE_BYTES", 20971520),
  importMaxRows: int("IMPORT_MAX_ROWS", 100000),
  importBatchSize: int("IMPORT_BATCH_SIZE", 500),
  importJobAttempts: int("IMPORT_JOB_ATTEMPTS", 3),
  importJobBackoffMs: int("IMPORT_JOB_BACKOFF_MS", 5000),
  inviteTtlDays: int("INVITE_TTL_DAYS", 7),
  s3: {
    endpoint: env.S3_ENDPOINT ?? "http://localhost:9000",
    region: env.S3_REGION ?? "us-east-1",
    accessKey: env.S3_ACCESS_KEY ?? "",
    secretKey: env.S3_SECRET_KEY ?? "",
    bucket: env.S3_BUCKET ?? "databridge",
  },
  databaseUrl: env.DATABASE_URL,
  apiPort: int("API_PORT", 4000),
  redisUrl: env.REDIS_URL ?? "redis://localhost:6379",
  isProd: env.NODE_ENV === "production",
  // per minute: login/register per email and password change per user (spec section 8)
  authRateLimit: 10,
  // per minute per IP across login and register: a CPU ceiling on argon2, not the main limit
  authIpRateLimit: 60,
  // per minute per user: each preview is an S3 GET plus pipeline work on 20 rows
  previewRateLimit: 30,
  // per minute per user: each upload streams up to importMaxFileBytes into S3
  uploadRateLimit: 10,
  // per minute per user, on invite create and on invite accept (each sends or burns a token lookup)
  inviteRateLimit: 10,
  // per minute per user: each failed-rows CSV download holds an S3 socket while it streams
  csvRateLimit: 10,
  // hard ceiling on one failed-rows CSV stream, however slowly the client reads
  csvStreamMaxMs: 600_000,
};
