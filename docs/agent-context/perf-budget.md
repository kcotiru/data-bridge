# Performance budget

Overrides the defaults in the agent-workflow `perf-budget` skill. Thresholds not listed here use the defaults.

## Web vitals (mobile emulation)
- LCP: 2.5s or less
- INP: 200ms or less
- CLS: 0.1 or less
- Lighthouse performance score: 90 or more on changed pages

## Bundle
- Initial JS per route: 330KB gzipped or less (re-baselined 2026-12-17 from 170KB to the measured post-trim maximum, rounded up; public and auth routes measure 186 to 224KB). React 19 plus Next 16 alone are a 130KB floor on every route.
- New client dependency over 30KB gzipped: needs written justification (shadcn charts / Recharts on the dashboard is the expected exception)

## Data
- No N+1 queries
- No unbounded list queries (paginate or limit)
- New hot-path queries: index, or EXPLAIN showing none is needed
- Hot paths in this project:
  - Import upload (`POST /api/orgs/:orgId/imports`): the request stream goes to MinIO and the CSV parser at the same time. The file is never held whole in memory. Memory stays flat for a 20 MB file.
  - Validation job throughput at 100k rows: streams the file, one `RecordUniqueValue` lookup per 1,000-row chunk (never per row), `ImportRowError` inserts in batches. Target: 100k rows validated in well under a minute on the dev machine.
  - Import job batch commit: one transaction per `IMPORT_BATCH_SIZE` (500) rows, one unique-values select and bulk inserts per batch (no per-row queries), under the per-dataset advisory lock.
  - Records table pagination: `GET /datasets/:id/records` is offset or keyset paged with a server-enforced max page size; index on `Record(datasetId, id)` (or `(datasetId, rowNumber)`), and no count over the full table on every page.
  - Dashboard aggregates: SQL aggregates over `Import` scoped by `orgId` (index on `Import(orgId, status, createdAt)`); constant query count regardless of import count.
  - Import detail polling (`GET /imports/:id` every 2s while non-terminal): single-row primary-key read with an `orgId` filter, no joins to error tables; polling stops at a terminal status and on unmount.

## Memory
- No growth across three repeated runs of a changed interaction (the 2s polling timer and TanStack Query subscriptions must clean up on unmount)

## Project notes
- Production build for measurement (never the dev server): `pnpm build`, then start infra (`docker compose up -d postgres redis minio bucket-init`), then `pnpm --filter @databridge/api start` (API, :4000), `pnpm --filter @databridge/api start:worker`, and `pnpm --filter @databridge/web start` (web, :3000, run with `API_URL` set at build time). Measure at http://localhost:3000. Note: `next start` with `output: "standalone"` warns; the container path `node .next/standalone/apps/web/server.js` is equivalent.
- Exceptions (with reason and date): none
