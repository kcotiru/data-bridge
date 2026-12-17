# DataBridge MVP: Design

Date: 2026-12-08
Status: draft, awaiting approval
Source brief: `2026-12-08-databridge-brief.md` (the full product vision, MVP scope, acceptance criteria, and invitation addendum, recorded verbatim).

## 1. Intent

DataBridge is a multi-tenant SaaS app for importing messy CSV files into datasets with a defined schema: upload, map columns, transform, validate, import in the background, then report on the rows that failed.

It is a **portfolio project** whose owner wants to get stronger at **backend architecture and testing**. Claude builds it and the owner reviews every change. That decides where the effort goes:

- The backend and its tests get the depth: a clean module structure, an import pipeline made of pure functions, background jobs that are safe to retry, and enforced tenant isolation. Each guarantee is proven by a test against real Postgres, Redis and MinIO.
- The frontend covers every MVP page and stays clean, built from stock shadcn/ui components without custom design work.
- Someone reviewing the portfolio should get from `docker compose up` to a working demo in about a minute, using seed data and sample CSVs.

Work arrives in small, reviewable tasks. Nothing is committed by the agent: every task is left staged in the working tree for the owner to commit.

## 2. Goals, non-goals, anti-goals

**Goals:** the 15 MVP acceptance criteria (brief, Part 2 section 3), each mapped to a test in section 12, and the "In Scope: MVP" list (brief, Part 2 section 1) plus the invitation addendum.

**Non-goals:** everything under "Out of Scope: Future Releases" (brief, Part 2 section 2), plus email delivery and hosted deployment. The brief also says that anything not explicitly in the MVP is a future enhancement. That covers features from the full vision the MVP narrowed away, such as editing, deleting, searching or exporting individual dataset records (the MVP only requires viewing them), deleting imports, and drag-and-drop beyond a standard file drop zone. Where the full vision is more specific than the MVP about something the MVP does include, the design follows the more specific version: date and dataset filters on import history (along with status), and the "recent import activity" list on the dashboard.

**Anti-goals** (failure even if it technically works):
- Mock functionality standing in for a required feature.
- Any path that lets one organization read or change another organization's data.
- A retried or resumed job that inserts the same row twice, or a failure that loses batches already committed.
- Tests that mock the database or queue to "prove" isolation or idempotency.
- Abstractions or infrastructure built for hypothetical future needs.
- Loading a whole CSV into memory.

## 3. Constraints

- Stack: Next.js (App Router), React, TypeScript, Tailwind, shadcn/ui; NestJS; PostgreSQL with Prisma; BullMQ on Redis; S3 API, with MinIO locally; Docker Compose; Vitest, Supertest, Playwright.
- Local only. No hosted deployment target. CI runs on GitHub Actions (section 11).
- Node 22, Docker 29, Compose v2 are installed on the dev machine (Windows 11).
- Configured through environment variables, with `.env.example` committed and `.env` gitignored.
- Defaults: max file size 20 MB (`IMPORT_MAX_FILE_BYTES`), max rows 100,000 (`IMPORT_MAX_ROWS`), invitation lifetime 7 days (`INVITE_TTL_DAYS`), batch size 500 (`IMPORT_BATCH_SIZE`), job attempts 3 (`IMPORT_JOB_ATTEMPTS`), exponential backoff starting at 5 s (`IMPORT_JOB_BACKOFF_MS`).

## 4. Approaches considered for validation

The workflow requires a validation summary before the user confirms an import.

| Option | What it does | Trade-off |
|---|---|---|
| **A. Full validation job, then an import job (chosen)** | "Validate" queues a job that streams the whole file, stores row errors and counts, and checks unique values against the dataset. "Confirm" queues a second job that streams the file again and commits valid rows in batches, re-checking uniqueness at save time. | The summary is exact before confirm. The file is read twice (seconds at 100k rows), and the import needs a draft stage before the six job statuses. |
| B. Sample preview, then a single job | The preview validates about 100 rows synchronously, and confirm runs one pass that validates and saves. | Simpler, and fits the six statuses exactly, but the summary before confirm is only an estimate. Weak against acceptance criteria 7 and 8. |
| C. Full validation inside the HTTP request | Validates inside the API request. | Rejected: holds requests open for seconds at 100k rows and duplicates the worker. |

The owner picked **A**. Both jobs call the same pure pipeline functions.

## 5. Decisions made with the owner

| Area | Behavior |
|---|---|
| Duplicate detection | A unique-field value repeated inside the same CSV is a `DUPLICATE_IN_FILE` error. The first occurrence is valid; later ones fail. |
| Unique violations | A value that conflicts with an existing record in the dataset is a `UNIQUE_VIOLATION` error. |
| Cancellation | PENDING: stops immediately. PROCESSING: finishes the current batch, then stops. Committed batches are kept. The status becomes CANCELLED. |
| Retry | Automatic BullMQ retries with exponential backoff. FAILED imports also get a manual retry. |
| Retry checkpoint | Resume after the last committed batch. |
| Idempotency | Per-row keys stop a row being saved twice. |
| Authentication | Custom NestJS auth: sessions stored in the database, delivered as an httpOnly cookie. |
| Passwords | Hashed (argon2id). |
| Membership | Users can belong to several organizations and switch between them with an organization selector. Registration creates the user's own organization with them as OWNER. |
| Invitations | See section 8. |

## 6. Architecture

### Repository layout

pnpm workspace:

```
apps/api        NestJS: HTTP server entry (main.ts) and worker entry (worker.ts)
  src/pipeline  pure TS: csv reading, mapping, transforms, validation (no Nest imports)
apps/web        Next.js App Router frontend
samples/        demo CSVs (clean, messy, large generated)
docker-compose.yml
```

Claude's call: there is no shared package to begin with. The web app defines the few response types it needs. Add `packages/contracts` only if keeping types in sync becomes painful.

### Processes (Compose services)

`postgres`, `redis`, `minio` (plus a one-shot service that creates the bucket), `api`, `worker`, `web`. The API and the worker share a codebase and Docker image but run as separate processes. `docker compose up` runs the full stack. Day-to-day development runs only the infrastructure in Compose and the apps with hot reload.

### Request path

The browser only talks to Next.js. Next.js rewrites `/api/*` to the NestJS API, so the session cookie is same-origin and no CORS setup is needed. API routes for organization-scoped resources are nested under `/api/orgs/:orgId/...`.

## 7. Data model (Prisma)

Every organization-owned table has an `orgId` column, including denormalized ones like `Record`.

- **User**: id, email (unique, stored lowercase), name, passwordHash, createdAt.
- **Session**: id, tokenHash (unique, SHA-256 of a random 32-byte token), userId, expiresAt, createdAt. Lasts 30 days. Logging out deletes the row.
- **Organization**: id, name, createdAt.
- **Membership**: userId, orgId, role (`OWNER | ADMIN | MEMBER`), createdAt. Unique on (userId, orgId).
- **Invitation**: id, orgId, email, role, tokenHash (unique), status (`PENDING | ACCEPTED | REVOKED`; an invitation is reported as `EXPIRED` once `expiresAt` has passed), invitedById, createdAt, expiresAt, acceptedAt, acceptedById.
- **Dataset**: id, orgId, name (unique per org), description, createdAt, updatedAt.
- **DatasetField**: id, datasetId, key (machine name, unique per dataset), label, type (`STRING | NUMBER | EMAIL | DATE | BOOLEAN`), required, unique, position.
- **Record**: id, orgId, datasetId, importId, rowNumber, data (JSONB keyed by field key), createdAt. **Unique on (importId, rowNumber)**: this is the per-row idempotency key.
- **RecordUniqueValue**: datasetId, fieldId, value (normalized text), recordId. **Primary key (datasetId, fieldId, value)**. It enforces unique fields across records stored as JSONB.
- **MappingTemplate**: id, orgId, datasetId, name, config (JSONB: a list of `{ sourceColumn, fieldKey, transforms[] }`), createdById, createdAt. Templates store transforms as well as column mappings (Claude's call).
- **Import**: id, orgId, datasetId, createdById, fileKey, fileName, fileSize, headers (text[]), rowCount, config (JSONB snapshot of mapping and transforms), status, validRows, invalidRows, processedRows, successCount, failedCount, checkpointRow, cancelRequestedAt, lastError, createdAt, validatedAt, queuedAt, startedAt, finishedAt.
- **ImportRowError**: id, importId, rowNumber, sourceColumn (nullable), fieldKey (nullable), errorType, message, phase (`VALIDATION | IMPORT`). Indexed on (importId, rowNumber).

Unique value normalization (Claude's call): EMAIL is compared lowercase, STRING exactly as stored after transforms, NUMBER in canonical decimal form, DATE as `YYYY-MM-DD`, BOOLEAN as `true`/`false`. Empty or null values never take part in uniqueness.

**Import status enum:** `DRAFT, VALIDATING, VALIDATED, PENDING, PROCESSING, COMPLETED, COMPLETED_WITH_ERRORS, FAILED, CANCELLED`. The first three are the draft stage that option A needs. Import history and the dashboard show only imports that have been confirmed (PENDING and later). Drafts live inside the New Import wizard.

**Schema edits** (Claude's call): there are two locks, and the strictest one that applies wins.
- **While any import on the dataset is `VALIDATING`, `VALIDATED`, `PENDING`, `PROCESSING` or `FAILED`:** only labels and field order can change. That keeps the field definitions an import was validated against identical through to its last batch, which the import job relies on (it re-runs the pipeline and assumes the same result, including on a manual retry of a `FAILED` import). `DRAFT` imports don't lock the schema; they're validated against whatever schema exists when validation runs.
- **Once the dataset has records:** you can also add optional non-unique fields. Changing a type, the required or unique flag, or deleting a field is blocked with a clear message.
- **Otherwise** (no records, no active import), every field property can be edited. A dataset can't be deleted while it has an import in `VALIDATING`, `PENDING` or `PROCESSING`. Deleting it cascades to its records, templates and imports.

## 8. Auth, organizations, invitations, RBAC

**Sessions:** login sets the cookie `db_session` (httpOnly, SameSite=Lax, Secure when `NODE_ENV=production`, path `/`). The cookie holds the raw token and the database stores only its hash. A global guard resolves the session on every request except the public routes (register, login, read invite). Login and register are rate-limited with `@nestjs/throttler`. CSRF protection rests on SameSite=Lax, every change being a non-GET request, and the API refusing `text/plain` and URL-encoded form bodies (JSON, or multipart for uploads only).

**Tenant isolation:** an `OrgMember` guard on every `/api/orgs/:orgId/*` route loads the caller's membership and attaches `{ orgId, role }` to the request. A request from someone who isn't a member gets 404. Every service query for an org-owned row filters on `orgId` as well as `id`, and a row from another organization looks the same as a missing one (404). This is proven by a cross-tenant test that enumerates every org-scoped route (section 11).
`ponytail:` this uses an app-level guard plus explicit `orgId` filters, with no Postgres RLS. If a second data-access path ever appears, the upgrade is RLS keyed on a per-transaction `app.org_id`.

**RBAC matrix** (Claude's call: the owner may adjust it):

| Action | OWNER | ADMIN | MEMBER |
|---|---|---|---|
| View datasets, records, imports, dashboard | yes | yes | yes |
| Run imports, create/use mapping templates, cancel/retry imports | yes | yes | yes |
| Create/edit/delete datasets and fields | yes | yes | no |
| Rename organization | yes | no | no |
| Invite OWNER | yes | no | no |
| Invite ADMIN or MEMBER, list/revoke invitations | yes | yes | no |
| Change roles / remove members | any member (the last OWNER can't be demoted or removed) | MEMBER and ADMIN only, never an OWNER | no |
| Leave an organization | yes (unless last OWNER) | yes | yes |

**Invitations** (owner's spec):
- OWNERs and ADMINs create an invitation with an email and a role. An ADMIN can't invite an OWNER.
- Creating one returns a link `/invite/<token>` with a random 32-byte token, of which only the hash is stored. The link is shown once, to be copied and shared by hand. No email is sent.
- It expires after `INVITE_TTL_DAYS` (default 7) and can be used only once. Acceptance runs in a transaction that sets `ACCEPTED` only if the invite is still `PENDING` and unexpired.
- Creating an invitation is rejected if the email already belongs to a member, or if a pending, unexpired invitation exists for the same email in the same org. A partial unique index on (orgId, email) `WHERE status = 'PENDING'` guards against races. Creating a new invitation first revokes any expired pending one for that email.
- The invite page shows the org name and role. A logged-out visitor can log in or register, with the email pre-filled and locked, and returns to the invite afterwards. To accept, the logged-in user's email must match the invitation email. If it doesn't, the page says so and offers to log out.
- Admins see pending invitations (email, role, created, expires, status) and can revoke them.
- A user who registers through an invite gets their own organization as well, like any other registration (Claude's call: one rule for registration).

**Organization switching:** the org selector in the top bar lists the user's memberships. The web URL carries the org (`/orgs/[orgId]/...`), so switching means navigating. After login the user lands in their most recently used org, stored on the user record.

## 9. Import pipeline

### Upload (API, streaming)

`POST /api/orgs/:orgId/imports` takes multipart data: datasetId and the file. The request stream is piped at the same time to MinIO (`@aws-sdk/lib-storage` `Upload`) and to a streaming CSV parser (`csv-parse`). The parser captures the headers, the first 20 rows as a sample, and the row count. Breaching the size or row limit aborts the upload, deletes the object and returns 413/422. The file is never held whole in memory.

File rules (Claude's calls): UTF-8 (a BOM is stripped), comma delimiter, a required header row, and headers that are non-empty and unique once trimmed. A `.csv` extension is required, but the MIME type isn't trusted. An empty file or a header-only file is rejected. If a data row has a different column count from the header, it becomes a `MALFORMED_ROW` error during validation; the upload itself isn't rejected.

This creates an Import in `DRAFT` and returns the headers, the sample rows and rowCount.

### Mapping and transforms (wizard state saved to the draft)

- The config lists one entry per destination field: `{ fieldKey, sourceColumn | null, transforms: [{ type, options? }] }`.
- Auto-suggest: a source column is pre-mapped when its normalized name (lowercase, with spaces, `_` and `-` removed) matches a field key or label.
- The UI flags required fields that are unmapped and blocks validation until they're mapped. Source columns left unmapped are shown and ignored.
- Default transforms are pre-filled by field type (Claude's call): TRIM on every field, plus `STRING_TO_NUMBER`, `PARSE_DATE` (format chosen by the user) or `STRING_TO_BOOLEAN` according to the type. The user can reorder or remove them.
- "Preview" runs the pipeline on the 20 sample rows synchronously and shows the transformed values with errors inline. This preview is instant and makes no database uniqueness check.
- Templates: save the current config under a name, or apply a saved template for this dataset. Entries whose source column isn't in the file are dropped, with a notice.
- Changing the config of a `VALIDATED` draft returns it to `DRAFT`.

### Pure pipeline functions (`apps/api/src/pipeline`)

`processRow(rawRow, headers, config, fields) -> { values, errors[] }` runs in this order:

1. **Map:** reads the source value for each field.
2. **Transform:** applies the field's transforms in order. Each one returns either a value or an error.
   - TRIM, LOWERCASE and UPPERCASE work on strings and leave non-strings alone.
   - `PARSE_DATE { format }` accepts one of `YYYY-MM-DD`, `MM/DD/YYYY`, `DD/MM/YYYY`, `DD-MM-YYYY`, `YYYY/MM/DD` and outputs `YYYY-MM-DD`. Impossible dates such as Feb 30 fail with `INVALID_DATE`.
   - `STRING_TO_NUMBER` strips `,` thousands separators, then requires a finite decimal. Anything else fails with `INVALID_NUMBER`.
   - `STRING_TO_BOOLEAN` takes true/false, yes/no, y/n, 1/0 and t/f, case-insensitive. Anything else fails with `INVALID_BOOLEAN`.
3. **Validate against the field type:** an empty string or null counts as missing, so a required field raises `REQUIRED_MISSING` and an optional one stores null. A string that is strictly in the target form is accepted (`-12.5`, `2024-01-31`, `true`/`false`), so a plain CSV value works without an explicit transform. A value of the wrong JS type is a `TYPE_MISMATCH`, for example a boolean produced into a NUMBER field. EMAIL is checked with a pragmatic regex (`INVALID_EMAIL`).
4. Errors carry the row number, source column, field key, type and a readable message, for example `Row 14, column "E-mail": "bob@" is not a valid email address.`

Row numbers follow spreadsheet convention: the header is row 1 and the first data row is row 2.

Error types: `REQUIRED_MISSING, INVALID_EMAIL, INVALID_NUMBER, INVALID_DATE, INVALID_BOOLEAN, TYPE_MISMATCH, DUPLICATE_IN_FILE, UNIQUE_VIOLATION, MALFORMED_ROW`.

### Validation job (`DRAFT -> VALIDATING -> VALIDATED`)

1. Streams the file from MinIO and runs `processRow` on each row.
2. Tracks unique values seen in the file in an in-memory `Set` per unique field and flags later occurrences as `DUPLICATE_IN_FILE`. `ponytail:` memory is bounded by the row limit (100k values per field). If the limit grows by orders of magnitude, move this into a temporary table.
3. Every 1,000 rows, looks up the chunk's unique values in `RecordUniqueValue` in one query and flags matches as `UNIQUE_VIOLATION`.
4. Writes `ImportRowError` rows (phase `VALIDATION`) in batches, then sets validRows and invalidRows, with `processedRows` as its progress, and ends at `VALIDATED`.
5. If the job fails, the import goes back to `DRAFT` with `lastError` and the user can run validation again. Re-running deletes the previous VALIDATION errors first.

The summary screen shows the valid and invalid counts, a breakdown by error type, and a paginated list of errors. Confirm is disabled when validRows is 0.

### Import job (`VALIDATED -> PENDING -> PROCESSING -> terminal`)

On confirm, the status becomes PENDING and a BullMQ job with `jobId = import.<id>.run.<n>` (dots, because BullMQ 6 rejects custom ids with more than two colons) is enqueued, where `n` increases with each manual retry. It runs with `attempts = IMPORT_JOB_ATTEMPTS` and exponential backoff.

The worker:
1. Sets PROCESSING and startedAt, then streams the file and skips rows up to `checkpointRow`.
2. Re-runs `processRow` and drops rows that have VALIDATION-phase errors. This is deterministic because the file and config are frozen at confirm.
3. For each batch of `IMPORT_BATCH_SIZE` rows, opens **one transaction** that:
   - re-reads `cancelRequestedAt`. If it's set, the transaction ends, the import becomes CANCELLED and the job stops.
   - takes `pg_advisory_xact_lock(hash(datasetId))`, which serializes commits to the same dataset so unique checks don't race. `ponytail:` this is a per-dataset lock; concurrent imports into one dataset commit in turn.
   - selects any existing `RecordUniqueValue` for the batch's unique values. Those rows get a `UNIQUE_VIOLATION` error with phase `IMPORT` (data that arrived after validation).
   - inserts the remaining records with `ON CONFLICT (importId, rowNumber) DO NOTHING`, then their unique values.
   - updates `successCount`, `failedCount`, `processedRows` and `checkpointRow`.
   Because the counters, checkpoint and rows commit together, a crash or retry resumes exactly after the last committed batch.
4. At the end it sets `COMPLETED` if `failedCount = 0`, otherwise `COMPLETED_WITH_ERRORS`, plus finishedAt. Here `failedCount` is the VALIDATION invalid rows plus the IMPORT-phase clashes.
5. A job whose attempts are exhausted moves to `FAILED` with `lastError`. Rows already committed stay.

**Cancel:** a PENDING import has its BullMQ job removed and becomes CANCELLED. A PROCESSING import gets `cancelRequestedAt` set; the worker stops at the next batch boundary and sets CANCELLED. If the job instead fails for good after a cancel was requested, it also ends CANCELLED. A `FAILED` import can also be cancelled, which discards it and releases its schema lock. `COMPLETED`, `COMPLETED_WITH_ERRORS` and `CANCELLED` imports can't be cancelled. Deleting a draft is allowed at any time; a validating job checks that its draft still exists every 1,000 rows and stops if it doesn't.

**Manual retry:** only for `FAILED`. The import goes back to PENDING and a new job with the next `n` is enqueued, so it resumes from `checkpointRow`.

**Progress:** the import detail page polls `GET /imports/:id` every 2 s while the status isn't terminal, and shows status, a progress bar (`processedRows / rowCount`) and live counts.

### Results

- **Import history:** paginated (offset-based, 20 per page), filtered by status, dataset and date range (the full brief asks for those three filters). Shows dataset, file, status badge, counts, created by and dates.
- **Import detail:** statistics, timings, the error-type breakdown, and a paginated list of row errors. It has Cancel and Retry buttons when they apply.
- **Failed rows CSV:** `GET /imports/:id/failed-rows.csv` streams the original file from MinIO again and outputs only the failed rows: every original column plus `_row_number` and `_errors` (all messages for the row joined with `; `). It reads errors in row order next to the file stream, so no failed-row data is copied into Postgres.
- **Dataset records view:** a paginated table with one column per field, read from `Record.data`.

## 10. Dashboard

All figures are scoped to the current organization and computed live by SQL aggregates over `Import` (PENDING and later only).

- Total imports, successful (`COMPLETED`), failed (`FAILED`), and processing (`PENDING` + `PROCESSING`). `COMPLETED_WITH_ERRORS` is shown as its own figure next to these rather than counted as a success or failure (Claude's call).
- Total records processed: the sum of `processedRows`.
- Activity chart: imports per day for the last 30 days, stacked by outcome, using shadcn charts (Recharts).
- Recent imports: the last 5.

## 11. Testing strategy

Runner: Vitest (with SWC so Nest decorators work) for the API, Playwright for end to end.

1. **Unit tests (pure, fast):** every transform, every validator, `processRow`, normalizing unique values, the row-number convention and CSV edge cases (BOM, quoted commas and newlines, ragged rows, duplicate headers).
2. **Integration tests (real Postgres, Redis and MinIO from a Compose `test` profile, separate database and bucket, reset between files):**
   - Validation job accuracy on a fixture CSV that hits every error type.
   - **Idempotency:** a failure is injected after batch k commits, then the job is retried. The record count equals the valid count, with no duplicate (importId, rowNumber), and the checkpoint resumes after batch k. The same holds for a manual retry from FAILED.
   - **Unique clash at save time:** two imports into the same dataset with overlapping unique values, confirmed one after the other. The second gets IMPORT-phase `UNIQUE_VIOLATION` errors and never a duplicate value.
   - **Cancellation:** cancelling a PENDING import means no job runs. Cancelling during PROCESSING stops at a batch boundary, keeps committed records and sets CANCELLED.
   - Upload limits: oversized files and too many rows are rejected, and the object is deleted.
3. **API tests (Supertest against the Nest app):**
   - Auth: register creates a user, an org and an OWNER membership. Login, logout, rejected bad credentials and an expired session.
   - **Cross-tenant matrix:** the test enumerates every `/api/orgs/:orgId/*` route from the Nest router. For each, a user from org B calls it against org A's resources and must get 404, with nothing changed. The test fails if a new route is added and not covered.
   - RBAC matrix from section 8, one assertion per row.
   - Invitations: an ADMIN can't invite an OWNER, duplicates and existing members are rejected, expired, revoked and already-used invitations are rejected, an email mismatch is rejected, and accepting creates the membership.
4. **Playwright:** (a) the full acceptance flow from register to downloading the failed-rows CSV; (b) the invitation flow: create a link, a second user registers through it and lands in the org.

**CI (owner's decision):** a GitHub Actions workflow (`.github/workflows/ci.yml`) runs on every push and pull request: lint and typecheck, unit tests, then integration and API tests against Postgres, Redis and MinIO service containers, then the Playwright suite against the built stack. All test code reads its connection details from environment variables (`DATABASE_URL`, `REDIS_URL`, `S3_ENDPOINT` and so on), so the same suite runs unchanged against the local Compose `test` profile and the CI service containers. Playwright traces are uploaded as an artifact when a run fails. The README carries the CI status badge. The repo has no remote yet, so the workflow first runs once the owner pushes to GitHub.

`ponytail:` no per-component frontend unit tests. Add them when UI logic grows beyond forms and tables.

## 12. Acceptance criteria to proof

Criteria quoted from the brief (Part 2 section 3).

| # | Criterion | Proven by |
|---|---|---|
| 1 | A user registers and receives a new organization workspace. | API auth test, Playwright (a) |
| 2 | The user creates a dataset and defines its schema. | API test, Playwright (a) |
| 3 | The user uploads a CSV file. | API upload test, Playwright (a) |
| 4 | The application parses the file and displays a preview. | API upload test, Playwright (a) |
| 5 | The user maps CSV columns to dataset fields. | Unit tests, Playwright (a) |
| 6 | The user configures supported transformations. | Unit tests, Playwright (a) |
| 7 | The application validates records and identifies invalid rows. | Validation job integration test, Playwright (a) |
| 8 | The user reviews the validation summary and confirms the import. | Playwright (a) |
| 9 | The backend queues the import for asynchronous processing. | Integration test |
| 10 | The user can monitor processing progress. | Playwright (a) |
| 11 | Valid records are persisted in the destination dataset. | Integration test |
| 12 | Invalid records and their associated errors are recorded. | Integration test |
| 13 | The user can inspect the completed import and download failed records. | API test on CSV content, Playwright (a) |
| 14 | Retrying eligible failed jobs does not unintentionally duplicate previously imported records. | Idempotency integration test |
| 15 | Users cannot access datasets, imports, or records belonging to other organizations. | Cross-tenant matrix test |

Also proven: the schema lock while an import is active (API test: a type change is rejected while an import is `VALIDATED`).

## 13. Pages

Public: `/login`, `/register`, `/invite/[token]`.
Inside the app shell (persistent sidebar, top bar with org selector and user menu): `/orgs/[orgId]/dashboard`, `/datasets`, `/datasets/new`, `/datasets/[id]` (with tabs for schema, records and templates), `/imports`, `/imports/new` (stepper: dataset, upload, preview, map and transform, validate, review and confirm), `/imports/[id]`, `/settings`, `/members` (members and invitations), and `/profile` (name and password change).

UI: neutral colors, subtle borders, stock shadcn/ui components, react-hook-form with zod for forms, TanStack Query for data fetching and polling, and status badges with consistent colors for each import status. Responsive down to 390 px: the sidebar collapses into a sheet, and tables scroll horizontally.

## 14. Seed and demo

`pnpm db:seed` creates the demo user `demo@databridge.local` (password printed in the README), the org "Acme Corp", two datasets (Customers with a unique email; Products with a unique SKU, number, boolean and date fields) and a mapping template. `samples/` contains a clean CSV, a messy CSV that triggers every error type, and a script that generates a 100k-row file. The README covers the quick start, an architecture diagram, how idempotency and tenant isolation work, and how to run each test layer.

## 15. Left to the builder

The exact NestJS module boundaries, the DTO validation library (zod is recommended, to match the frontend), names for the BullMQ queue and job types, the Prisma migration layout, page component structure, and the test helper design. Also left to the builder, with a short note in the plan for each: whether `docker compose up` runs migrations and the seed automatically, how a draft is resumed or discarded in the wizard, resetting `processedRows` when an import is confirmed, how the import job skips rows that failed validation when it resumes, and 403 versus 404 for role failures (cross-tenant access is always 404). Builders follow this document wherever it is specific.
