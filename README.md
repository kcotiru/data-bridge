# DataBridge

[![CI](https://github.com/OWNER/REPO/actions/workflows/ci.yml/badge.svg)](https://github.com/OWNER/REPO/actions/workflows/ci.yml) <!-- replace OWNER/REPO once a remote exists -->

Multi-tenant CSV import platform: upload, map, transform, validate, import in the background, review failed rows.

The failed-rows CSV download prefixes `'` to any header or cell that starts with `=`, `+`, `-`, `@`, tab or carriage return (plain numbers such as `-5` excepted), so a spreadsheet shows it as text instead of running it.

## Quick start

Requires Node 22, pnpm 12 (`corepack enable`) and Docker.

```bash
cp .env.example .env
pnpm install
docker compose up -d postgres redis minio bucket-init   # infra only
pnpm --filter @databridge/api db:migrate                 # apply migrations
pnpm --filter @databridge/api db:seed                    # demo data (idempotent)
pnpm dev                                                 # api (:4000) + web (:3000)
pnpm --filter @databridge/api dev:worker                 # background worker
```

Full stack in containers: `docker compose up --build`. A one-shot `migrate` service runs `prisma migrate deploy` before the api and worker start; seed it from the host with `pnpm --filter @databridge/api db:seed`.

Open <http://localhost:3000>. Health check: <http://localhost:3000/api/health>.

## Deployment notes

The browser sends everything through the web app's `/api` rewrite except the file upload, which it posts straight to the API (Next.js caps the bodies it proxies). The API allows that one cross-origin request only from `WEB_ORIGIN`.

- `NEXT_PUBLIC_API_ORIGIN` (web, build time): the API's origin as the browser sees it, for example `https://api.example.com`. Defaults to `http://localhost:4000`. Next inlines it into the client bundle, so set it before `next build` (the web Dockerfile takes it as a build arg).
- `WEB_ORIGIN`: the web app's exact origin, for example `https://app.example.com`. Required when `NODE_ENV=production`; defaults to `http://localhost:3000` otherwise.
- `COOKIE_DOMAIN`: set only when web and api run on different hosts, so the session cookie reaches the API too. Leave it empty when both share a host; ports do not separate cookies. The cookie goes to every subdomain of the value you set, so use the narrowest parent you control: put the API under the web host (web on `app.example.com`, API on `api.app.example.com`, `COOKIE_DOMAIN=app.example.com`). Never set it to a domain whose other subdomains you don't control, or the session token reaches them.
- Web and API must be same-site (same registrable domain), or the browser will not send the `SameSite=Lax` session cookie with the upload.

## Demo

Log in as `demo@databridge.local` / `databridge-demo` (local demo data only). The seed creates the org "Acme Corp", the datasets Customers (unique email) and Products (unique SKU, with number, boolean and date fields), and the Customers template "Customers CSV".

Sample files in `samples/`:

- `customers-clean.csv`: 10 valid rows. Import it first.
- `customers-messy.csv`: one row per error type. With the template applied you get every type except `TYPE_MISMATCH`, which comes from the mapping, not the data: set the Referrals transform to "string to boolean" and the `yes` row produces a boolean for a NUMBER field. `UNIQUE_VIOLATION` needs the clean file imported first.
- `node samples/generate-large.mjs` writes `customers-100k.csv` (gitignored) for load testing.

Dates (the PARSE_DATE transform) are accepted from 0100-01-01 to 9999-12-31 with four-digit years; years 0000 to 0099 are rejected as `INVALID_DATE`.

## Architecture

```mermaid
flowchart LR
  B[Browser] --> W[web: Next.js]
  W -- /api rewrite --> A[api: NestJS]
  A --> P[(Postgres)]
  A -- upload stream --> S[(MinIO / S3)]
  A -- enqueue --> R[(Redis / BullMQ)]
  R --> K[worker]
  K --> P
  K -- read file --> S
```

The api handles requests and only enqueues work; the worker runs validation and import jobs. Both are the same image.

## How idempotency works

- Confirm and retry move the import to PENDING and bump `importRunSeq`, then enqueue the BullMQ job `import.<importId>.run.<seq>`. The fixed job id makes a repeated enqueue a no-op, and the failure handler only touches the run with that seq. A job for an import no longer PENDING or PROCESSING exits without work.
- The import job commits each batch in one transaction together with its counters and `checkpointRow`. A retry resumes after the last committed batch; a run that finds the checkpoint moved stops.
- Records are inserted with `ON CONFLICT DO NOTHING` on `(importId, rowNumber)`, so a replayed batch cannot duplicate rows. `Dataset.recordCount` is incremented by the rows actually inserted, inside the same transaction.
- Unique fields are enforced by the `RecordUniqueValue` primary key `(datasetId, fieldId, value)`, checked again inside each batch.

## How tenant isolation works

- Every route under `/api/orgs/:orgId` passes `OrgMemberGuard`: no membership gives 404 (the org's existence is not revealed), the wrong role gives 403.
- Every query is scoped by the guard's `orgId`, never by a client-supplied one.
- Records, templates and imports reference their dataset by `(orgId, datasetId)`, so the database rejects a row pointing at another org's dataset.
- `apps/api/test/tenant-isolation.spec.ts` covers cross-tenant reads and writes.

## Tests

```bash
pnpm lint && pnpm typecheck
pnpm test                                                                # unit tests (api and web)
docker compose --profile test up -d postgres-test redis minio bucket-init
pnpm test:int                                                            # api integration tests
# e2e: stack running (api, worker, `next build && next start`), then:
pnpm test:e2e                                                            # Playwright; E2E_BASE_URL defaults to http://localhost:3000
```

See `docs/agent-context/stack.md` for commands and conventions.
