# DataBridge MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Routing and the no-commit rules come from `agent-workflow:task-routing`.

**Goal:** Build the DataBridge MVP: multi-tenant CSV import with mapping, transforms, two-stage background validation and import, error reporting, and a dashboard, proven by unit, integration, API and Playwright tests.

**Architecture:** pnpm monorepo. `apps/api` is NestJS 12 with two entrypoints (HTTP `main.ts`, BullMQ `worker.ts`) over Prisma 7 / Postgres 18, Redis 8 and MinIO. Import logic lives in pure functions under `apps/api/src/pipeline` and is driven by two job functions (`runValidation`, `runImport`) that tests call directly. `apps/web` is Next.js 16 with stock shadcn/ui, talking to the API only through the `/api/*` rewrite.

**Tech Stack:** see `docs/agent-context/stack.md` (exact versions, commands, conventions).

**Spec:** `docs/superpowers/specs/2026-12-08-databridge-mvp-design.md` (design, authoritative) and `docs/superpowers/specs/2026-12-08-databridge-brief.md` (owner's brief). Executors read the spec section each task cites.

## Global Constraints

- **Never run `git commit`, `git push`, `git add` or `git merge`.** Builders leave changes unstaged; the orchestrator stages after review.
- Never write the em dash character in code, comments, docs or UI copy.
- Versions are pinned per `docs/agent-context/stack.md`. Prisma stays on 7.10.1. Do not add `nestjs-zod`, `@nestjs/config` or `@nestjs/bullmq`. Any new dependency must be justified in the builder report.
- Env vars and defaults (spec section 3): `IMPORT_MAX_FILE_BYTES=20971520`, `IMPORT_MAX_ROWS=100000`, `IMPORT_BATCH_SIZE=500`, `IMPORT_JOB_ATTEMPTS=3`, `IMPORT_JOB_BACKOFF_MS=5000`, `INVITE_TTL_DAYS=7`. All read through `apps/api/src/config.ts` (Task 3), never `process.env` scattered in services.
- Every org-owned query filters on `orgId` as well as `id`; a row from another org is 404, never 403 (spec section 8).
- API error body shape: `{ statusCode: number, code: string, message: string, details?: unknown }`. `code` is SCREAMING_SNAKE (for example `SCHEMA_LOCKED`, `INVALID_STATE`).
- Row numbers: header is row 1, first data row is row 2 (spec section 9).
- Users see import status labels from `docs/agent-context/design-system.md` (`PENDING` shows as "Queued"); enum names never appear in UI copy.
- Files kebab-case; unit tests colocated `*.spec.ts`; integration and API tests in `apps/api/test/`; Playwright in `apps/web/e2e/`. Tests read `TEST_*` env vars, never hardcode connection strings.
- Ponytail: shortest working diff, no speculative abstractions; deliberate ceilings get a `ponytail:` comment.

## Review Focus

1. **CSV with CRLF line endings and quoted fields containing commas and newlines:** parsed as one record each, row numbers count records not lines. Test in Task 8.
2. **Unique EMAIL values differing only by case or surrounding space inside one file** (`Bob@x.com`, ` bob@x.com`): the second is `DUPLICATE_IN_FILE` once TRIM runs, and case never matters. Test in Task 7.
3. **Number strings that look numeric but are not** (`1,2,3`, `1e5`, `12.`, `--1`, empty after trim): `STRING_TO_NUMBER` rejects all but valid thousands-grouped decimals; `1,234.5` passes. Test in Task 7.
4. **Double-clicked Validate or Confirm:** the second request gets 409 `INVALID_STATE` and exactly one BullMQ job exists. Test in Task 11.
5. **A `.csv` file that is empty, header-only, has blank or duplicate headers (after trim), or is a binary blob:** 422 with a readable `message`, nothing left in the bucket. Test in Task 8.

---

## Phase A: Backend foundation

### Task 1: Database schema and initial migration

**Owner:** agent-workflow:database
**Reviewers:** agent-workflow:code-reviewer, agent-workflow:db-reviewer

**Files:**
- Modify: `apps/api/prisma/schema.prisma`
- Create: `apps/api/prisma/migrations/<timestamp>_init/migration.sql` (generated, then hand-edited for the partial index)
- Test: `apps/api/test/schema.spec.ts` (runs once Task 2's harness exists; write it now, run it in Task 2)

**Interfaces:**
- Produces: Prisma models and enums exactly as spec section 7, with these names: `User, Session, Organization, Membership, Invitation, Dataset, DatasetField, Record, RecordUniqueValue, MappingTemplate, Import, ImportRowError`; enums `Role { OWNER ADMIN MEMBER }`, `InvitationStatus { PENDING ACCEPTED REVOKED }`, `FieldType { STRING NUMBER EMAIL DATE BOOLEAN }`, `ImportStatus { DRAFT VALIDATING VALIDATED PENDING PROCESSING COMPLETED COMPLETED_WITH_ERRORS FAILED CANCELLED }`, `ErrorType { REQUIRED_MISSING INVALID_EMAIL INVALID_NUMBER INVALID_DATE INVALID_BOOLEAN TYPE_MISMATCH DUPLICATE_IN_FILE UNIQUE_VIOLATION MALFORMED_ROW }`, `ErrorPhase { VALIDATION IMPORT }`.
- `User.lastOrgId String?`. `Import.importRunSeq Int @default(0)` (the `n` in job ids). Counters default 0. IDs are `String @id @default(uuid(7))` (or `cuid()` if uuid(7) is unavailable in 7.10.1).

- [ ] **Step 1: Write the schema.** Constraints and indexes that matter:
  - `Membership @@unique([userId, orgId])`, `@@index([orgId])`.
  - `Dataset @@unique([orgId, name])`. `DatasetField @@unique([datasetId, key])`.
  - `Record @@unique([importId, rowNumber])`, `@@index([datasetId, createdAt])`, `data Json` (jsonb).
  - `RecordUniqueValue @@id([datasetId, fieldId, value])`, `recordId` FK with cascade.
  - `Import @@index([orgId, status, createdAt])`, `@@index([orgId, datasetId])`.
  - `ImportRowError @@index([importId, rowNumber])`.
  - Cascades: Organization deletes everything under it; Dataset deletes fields, records, unique values, templates and imports; Import deletes its errors. `Record.importId` is a plain indexed column with no FK (only drafts are ever deleted, and they own no records). Session and Membership cascade on User delete.
- [ ] **Step 2: Generate the migration** with `pnpm --filter @databridge/api exec prisma migrate dev --name init --create-only`, then append the partial index by hand:
  ```sql
  CREATE UNIQUE INDEX "Invitation_orgId_email_pending_key" ON "Invitation" ("orgId", "email") WHERE "status" = 'PENDING';
  ```
- [ ] **Step 3: Write `apps/api/test/schema.spec.ts`** asserting via raw SQL on the test DB: (a) inserting two PENDING invitations for the same `(orgId, email)` throws a unique violation, while PENDING + REVOKED does not; (b) inserting two `Record` rows with the same `(importId, rowNumber)` throws; (c) inserting two `RecordUniqueValue` with the same PK throws.
- [ ] **Step 4: Apply** `pnpm --filter @databridge/api db:migrate` against local infra. Expected: "Your database is now in sync". `pnpm typecheck` passes.
- [ ] **Step 5: Leave changes unstaged.**

### Task 2: Integration test harness and CI service containers

**Owner:** agent-workflow:test-engineer
**Reviewers:** agent-workflow:code-reviewer

**Files:**
- Modify: `apps/api/vitest.config.mts` (two projects), `apps/api/package.json` (scripts), root `package.json` (`test:int`), `.github/workflows/ci.yml`
- Create: `apps/api/test/setup/global-setup.ts`, `apps/api/test/setup/env.ts`, `apps/api/test/helpers/app.ts`, `apps/api/test/helpers/db.ts`

**Interfaces:**
- Produces:
  - `pnpm test` runs project `unit` (`src/**/*.spec.ts`), no infra needed. `pnpm test:int` runs project `integration` (`test/**/*.spec.ts`), `fileParallelism: false`.
  - `test/setup/env.ts` (setupFiles): maps `TEST_DATABASE_URL -> DATABASE_URL`, `TEST_REDIS_URL -> REDIS_URL`, `TEST_S3_BUCKET -> S3_BUCKET` before any app import.
  - `global-setup.ts`: runs `prisma migrate deploy` against `TEST_DATABASE_URL`.
  - `createTestApp(): Promise<{ app: INestApplication; prisma: PrismaService; close(): Promise<void> }>` builds `AppModule` the same way `main.ts` does (call one exported `configureApp(app)` from `src/main.ts` so prefix, pipes and filters match production).
  - `resetDb(prisma): Promise<void>` truncates every table (`TRUNCATE ... RESTART IDENTITY CASCADE`, table list read from `pg_tables`, excluding `_prisma_migrations`).
- Consumes: Task 1 schema.

- [ ] **Step 1:** Run Task 1's `schema.spec.ts` under the new `integration` project. Expected: FAIL before setup exists, PASS after.
- [ ] **Step 2:** Add `test/health.spec.ts`: `GET /api/health` via Supertest on `createTestApp()` returns 200 `{ status: "ok" }`.
- [ ] **Step 3:** Update CI: job `unit` (lint, typecheck, `pnpm test`) and job `integration` with service containers `postgres:18-alpine` (db `databridge_test`), `redis:8-alpine`, and MinIO (`cgr.dev/chainguard/minio`, plus an `aws s3 mb` step for `databridge-test`), running `pnpm test:int` with `TEST_*` env set. Playwright job comes in Task 25.
- [ ] **Step 4:** Verify locally: `docker compose --profile test up -d postgres-test redis minio bucket-init`, then `pnpm test` and `pnpm test:int`. Expected: both PASS (schema + health specs).
- [ ] **Step 5: Leave changes unstaged.**

### Task 3: App plumbing, config, and authentication

**Owner:** agent-workflow:backend
**Reviewers:** agent-workflow:code-reviewer, agent-workflow:security-reviewer

**Files:**
- Create: `apps/api/src/config.ts`, `apps/api/src/common/zod.pipe.ts`, `apps/api/src/common/http-exception.filter.ts`, `apps/api/src/common/json-only.middleware.ts`, `apps/api/src/auth/{auth.module,auth.controller,auth.service,session.guard,decorators}.ts`, `apps/api/test/helpers/auth.ts`, `apps/api/test/auth.spec.ts`, `apps/api/src/auth/auth.service.spec.ts`
- Modify: `apps/api/src/main.ts` (export `configureApp`), `apps/api/src/app.module.ts`, `apps/api/package.json` (add `zod@4.6.7`, `cookie-parser` + types)

**Interfaces:**
- Produces:
  - `config` object: `{ importMaxFileBytes, importMaxRows, importBatchSize, importJobAttempts, importJobBackoffMs, inviteTtlDays, s3: { endpoint, region, accessKey, secretKey, bucket }, redisUrl, isProd }`.
  - `ZodPipe(schema: ZodType)` for `@Body(new ZodPipe(schema))` / `@Query(...)`; failure -> 400 `VALIDATION_FAILED` with `details` = zod issues.
  - Decorators: `@Public()`, `@CurrentUser(): AuthUser` where `type AuthUser = { id: string; email: string; name: string }`.
  - Global `SessionGuard` (APP_GUARD): reads cookie `db_session`, looks up `Session` by `sha256(token)`, rejects expired with 401 `UNAUTHENTICATED`.
  - Test helper `registerUser(app, overrides?: Partial<{email, password, name}>): Promise<{ agent: TestAgent; user: AuthUser; orgId: string }>` returning a Supertest agent that carries the cookie.
- Routes (spec section 8):
  - `POST /api/auth/register {email, password (min 8, max 200), name}` -> 201 `{ user, orgId }`. Creates User, Organization named `"<name>'s workspace"`, OWNER Membership, Session, sets `lastOrgId`, in one transaction. Duplicate email: 409 `EMAIL_TAKEN`.
  - `POST /api/auth/login {email, password}` -> 200 `{ user }`; bad credentials 401 `INVALID_CREDENTIALS` (same message for unknown email and wrong password).
  - `POST /api/auth/logout` -> 204, deletes the session row, clears cookie.
  - `GET /api/auth/me` -> `{ user, memberships: [{ orgId, orgName, role }], lastOrgId }`.
  - `PATCH /api/auth/me {name}`; `POST /api/auth/me/password {currentPassword, newPassword}` (wrong current: 400 `INVALID_CREDENTIALS`; success deletes all other sessions of that user).
  - Login and register throttled: 10 requests per minute per IP (`@nestjs/throttler`).
- Cookie: `db_session`, httpOnly, `SameSite=Lax`, `Secure` when `config.isProd`, path `/`, `maxAge` 30 days. Emails lowercased and trimmed on every write and lookup.
- `json-only.middleware`: non-GET/HEAD requests whose `Content-Type` is not `application/json` or `multipart/form-data` get 415 `UNSUPPORTED_MEDIA_TYPE` (CSRF hardening, spec section 8). Requests without a body (204-style POSTs like logout) are allowed with no content type.

- [ ] **Step 1: Unit tests** in `auth.service.spec.ts`: `hashToken("abc")` equals the hex sha256 of "abc"; `newSessionToken()` returns 43+ char base64url and two calls differ.
- [ ] **Step 2: API tests** in `test/auth.spec.ts`, each must fail first:
  - `register creates user, own org and OWNER membership` (assert `/auth/me` memberships length 1, role `OWNER`, orgName `"Ada's workspace"` for name `Ada`).
  - `register with existing email (different case) is 409 EMAIL_TAKEN`.
  - `login with wrong password and with unknown email both return 401 with identical body`.
  - `logout deletes the session; /auth/me afterwards is 401`.
  - `expired session is 401` (set `expiresAt` in the past via prisma).
  - `cookie has HttpOnly and SameSite=Lax`.
  - `text/plain POST to /auth/login is 415`.
  - `password change invalidates other sessions` (two agents, change on one, the other gets 401).
- [ ] **Step 3: Implement** with argon2id (`argon2.hash` defaults), tokens from `crypto.randomBytes(32).toString("base64url")`.
- [ ] **Step 4: Run** `pnpm test` and `pnpm test:int`. Expected: PASS.
- [ ] **Step 5: Leave changes unstaged.**

### Task 4: Organization scoping, membership and roles

**Owner:** agent-workflow:backend
**Reviewers:** agent-workflow:code-reviewer, agent-workflow:security-reviewer

**Files:**
- Create: `apps/api/src/orgs/{orgs.module,orgs.controller,orgs.service,org-member.guard,roles.decorator}.ts`, `apps/api/test/orgs.spec.ts`

**Interfaces:**
- Consumes: Task 3 `SessionGuard`, `@CurrentUser`, `registerUser`.
- Produces:
  - `OrgMemberGuard` applied to every controller under `orgs/:orgId`: loads `Membership(userId, orgId)`, no membership -> 404 `NOT_FOUND`; attaches `OrgContext = { orgId: string; role: Role }`.
  - `@Org(): OrgContext` param decorator; `@Roles(...roles: Role[])` checked by the same guard, failure -> 403 `FORBIDDEN` (the caller is a member, so 403 is honest).
  - Test helper (add to `test/helpers/auth.ts`): `addMember(prisma, orgId, userId, role)`.
- Routes:
  - `GET /api/orgs/:orgId` -> `{ id, name, role }` and sets `User.lastOrgId`.
  - `PATCH /api/orgs/:orgId {name}` OWNER only.
  - `GET /api/orgs/:orgId/members` -> `[{ userId, name, email, role, joinedAt }]`.
  - `PATCH /api/orgs/:orgId/members/:userId {role}` and `DELETE /api/orgs/:orgId/members/:userId` (self-delete = leave). Rules from spec section 8 RBAC matrix: OWNER may change/remove anyone; ADMIN may change/remove only MEMBER and ADMIN and may not grant OWNER; MEMBER may only remove self. The last OWNER can't be demoted or removed: 409 `LAST_OWNER`.

- [ ] **Step 1: API tests** in `test/orgs.spec.ts` (fail first):
  - `non-member GET /orgs/:orgId is 404`.
  - `GET /orgs/:orgId sets lastOrgId` (check `/auth/me`).
  - `ADMIN cannot rename org (403); OWNER can`.
  - `ADMIN cannot change an OWNER's role or remove an OWNER (403)`.
  - `ADMIN cannot promote anyone to OWNER (403)`.
  - `last OWNER cannot leave or be demoted (409 LAST_OWNER); with two OWNERs one can leave`.
  - `MEMBER can leave; MEMBER cannot remove another member (403)`.
- [ ] **Step 2: Implement.** Role checks live in `orgs.service.ts` as one function `assertCanManage(actor: Role, targetRole: Role, newRole?: Role)` with a colocated unit test table covering the matrix rows.
- [ ] **Step 3: Run** `pnpm test && pnpm test:int`. Expected: PASS.
- [ ] **Step 4: Leave changes unstaged.**

### Task 5: Invitations

**Owner:** agent-workflow:backend
**Reviewers:** agent-workflow:code-reviewer, agent-workflow:security-reviewer

**Files:**
- Create: `apps/api/src/invitations/{invitations.module,invitations.controller,invitations.service}.ts`, `apps/api/test/invitations.spec.ts`

**Interfaces:**
- Consumes: Task 4 `OrgMemberGuard`, `@Roles`, `@Org`; Task 3 `hashToken`, `newSessionToken` (reuse for invite tokens).
- Routes (spec section 8):
  - `POST /api/orgs/:orgId/invitations {email, role}` OWNER/ADMIN -> 201 `{ invitation, url: "/invite/<token>" }` (path only; the web app prefixes its origin). ADMIN inviting OWNER: 403. Email already a member: 409 `ALREADY_MEMBER`. Pending unexpired invite exists: 409 `INVITE_EXISTS`. An expired PENDING invite for that email is set REVOKED in the same transaction first.
  - `GET /api/orgs/:orgId/invitations` OWNER/ADMIN -> pending only, each with `status` computed as `EXPIRED` when `expiresAt < now`.
  - `DELETE /api/orgs/:orgId/invitations/:id` OWNER/ADMIN -> sets REVOKED (404 if other org).
  - `GET /api/invitations/:token` `@Public` -> `{ orgName, role, email, status }` (`status` includes computed `EXPIRED`); unknown token 404.
  - `POST /api/invitations/:token/accept` (authenticated): email mismatch 403 `EMAIL_MISMATCH`; not PENDING or expired 410 `INVITE_UNAVAILABLE`; already a member 409 `ALREADY_MEMBER`. Success: in one transaction `updateMany({ where: { id, status: PENDING, expiresAt: { gt: now } }, data: { status: ACCEPTED, acceptedAt, acceptedById } })`, require count 1 else 410, then create Membership and set `lastOrgId`. Returns `{ orgId }`.

- [ ] **Step 1: API tests** (fail first): `ADMIN cannot invite OWNER`, `OWNER can invite OWNER`, `MEMBER cannot invite (403)`, `duplicate pending invite is 409 INVITE_EXISTS`, `inviting an existing member is 409 ALREADY_MEMBER`, `expired pending invite is replaced by a new one`, `accept with different email is 403 EMAIL_MISMATCH`, `accept creates membership with invited role`, `second accept of same token is 410`, `accept after revoke is 410`, `accept after expiry is 410`, `public GET shows orgName and role without auth`, `token is not stored in plain text` (DB `tokenHash` differs from token), `INVITE_TTL_DAYS controls expiresAt` (set config to 1 in test, expect ~24h).
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run** `pnpm test:int`. Expected: PASS.
- [ ] **Step 4: Leave changes unstaged.**

### Task 6: Datasets, fields with schema locks, and records listing

**Owner:** agent-workflow:backend
**Reviewers:** agent-workflow:code-reviewer, agent-workflow:security-reviewer, agent-workflow:performance-reviewer

**Files:**
- Create: `apps/api/src/datasets/{datasets.module,datasets.controller,datasets.service,schema-lock.ts,schema-lock.spec.ts}`, `apps/api/test/datasets.spec.ts`

**Interfaces:**
- Consumes: Task 4 guard and decorators.
- Produces: `type FieldInput = { id?: string; key: string; label: string; type: FieldType; required: boolean; unique: boolean }` (key: `^[a-z][a-z0-9_]{0,62}$`, unique within the dataset; label 1-100 chars; position = array index).
  `checkSchemaChange(current: DatasetField[], next: FieldInput[], state: { hasRecords: boolean; hasActiveImport: boolean }): { ok: true } | { ok: false; reason: string }` in `schema-lock.ts` (pure). Active = any import in `VALIDATING | VALIDATED | PENDING | PROCESSING`.
- Routes:
  - `GET /api/orgs/:orgId/datasets` -> `[{ id, name, description, fieldCount, recordCount, updatedAt }]`.
  - `POST /api/orgs/:orgId/datasets {name, description?, fields: FieldInput[] (min 1)}` OWNER/ADMIN. Name taken: 409 `NAME_TAKEN`.
  - `GET /api/orgs/:orgId/datasets/:datasetId` -> dataset with ordered `fields`, `recordCount`, `locked: { hasRecords, hasActiveImport }`.
  - `PATCH /api/orgs/:orgId/datasets/:datasetId {name?, description?}` OWNER/ADMIN.
  - `PUT /api/orgs/:orgId/datasets/:datasetId/fields {fields: FieldInput[]}` OWNER/ADMIN; runs `checkSchemaChange`, failure -> 409 `SCHEMA_LOCKED` with `reason`.
  - `DELETE /api/orgs/:orgId/datasets/:datasetId` OWNER/ADMIN; active import -> 409 `DATASET_BUSY`; also deletes the S3 objects of its imports (best effort, logged).
  - `GET /api/orgs/:orgId/datasets/:datasetId/records?page=1&pageSize=50` (pageSize max 100) -> `{ items: [{ id, rowNumber, importId, data, createdAt }], total, page, pageSize }`, ordered by `createdAt desc, id`.

- [ ] **Step 1: Unit tests** in `schema-lock.spec.ts`, one per rule of spec section 7: no records + no active import allows type change and delete; active import allows only label and order changes (rejects adding a field, type change, required flip, unique flip, delete); with records allows adding an optional non-unique field, rejects adding a required field, adding a unique field, type change, delete; relabel and reorder always allowed.
- [ ] **Step 2: API tests**: CRUD happy path; `MEMBER cannot create (403)`; `duplicate key in fields is 400`; `type change while an import is VALIDATED is 409 SCHEMA_LOCKED` (insert the Import row directly with prisma); `delete with PROCESSING import is 409 DATASET_BUSY`; records pagination returns `total` and respects `pageSize` cap.
- [ ] **Step 3: Implement.** `recordCount` read from the cached `Dataset.recordCount` column (no `_count` over Record), not loading rows.
- [ ] **Step 4: Run** `pnpm test && pnpm test:int`. Expected: PASS.
- [ ] **Step 5: Leave changes unstaged.**

### Task 7: Pipeline pure functions

**Owner:** agent-workflow:backend
**Reviewers:** agent-workflow:code-reviewer

**Files:**
- Create: `apps/api/src/pipeline/{types,transforms,validate,process-row,normalize,suggest}.ts` and colocated `*.spec.ts` for each of transforms, validate, process-row, normalize, suggest.

**Interfaces:**
- Produces (in `types.ts`; no Nest or Prisma imports in this folder; `FieldType` and `ErrorType` are string unions with the same members as the Prisma enums):
  ```ts
  type DateFormat = "YYYY-MM-DD" | "MM/DD/YYYY" | "DD/MM/YYYY" | "DD-MM-YYYY" | "YYYY/MM/DD";
  type Transform =
    | { type: "TRIM" | "LOWERCASE" | "UPPERCASE" | "STRING_TO_NUMBER" | "STRING_TO_BOOLEAN" }
    | { type: "PARSE_DATE"; format: DateFormat };
  type FieldMapping = { fieldKey: string; sourceColumn: string | null; transforms: Transform[] };
  type ImportConfig = { mappings: FieldMapping[] };
  type FieldDef = { id: string; key: string; label: string; type: FieldType; required: boolean; unique: boolean };
  type Value = string | number | boolean | null;
  type RowError = { rowNumber: number; sourceColumn: string | null; fieldKey: string | null; errorType: ErrorType; message: string };
  type RowResult = { values: Record<string, Value>; errors: RowError[] };
  ```
  - `applyTransform(t: Transform, v: Value): { ok: true; value: Value } | { ok: false; errorType: ErrorType; reason: string }`
  - `processRow(cells: string[], rowNumber: number, headers: string[], config: ImportConfig, fields: FieldDef[]): RowResult`. If `cells.length !== headers.length` returns a single `MALFORMED_ROW` error (fieldKey and sourceColumn null). Unmapped optional fields get `null`; unmapped required fields cannot occur (rejected at config save, Task 9) but return `REQUIRED_MISSING` if they do.
  - `normalizeUnique(type: FieldType, v: Value): string | null` (spec section 7: EMAIL lowercase, STRING as-is, NUMBER `String(Number(v))`, DATE `YYYY-MM-DD`, BOOLEAN `"true"|"false"`, null or `""` -> null).
  - `defaultTransforms(type: FieldType): Transform[]` (TRIM + type converter; DATE uses `YYYY-MM-DD`).
  - `suggestMappings(headers: string[], fields: FieldDef[]): FieldMapping[]` (normalize = lowercase, strip spaces, `_`, `-`; match field key or label; each header used at most once; transforms = `defaultTransforms(field.type)`).
  - `formatError(e: RowError): string` produces the spec section 9 message style, for example `Row 14, column "E-mail": "bob@" is not a valid email address.`
- Values in `values` are typed: NUMBER -> `number`, BOOLEAN -> `boolean`, DATE -> `"YYYY-MM-DD"` string, others string.

- [ ] **Step 1: Write the specs** (fail first). Required cases with exact values:
  - transforms: `TRIM("  a ") = "a"`; `UPPERCASE(5) = 5` (non-string untouched); `STRING_TO_NUMBER("1,234.5") = 1234.5`; rejects `"1,2,3"`, `"1e5"`, `"12."`, `"--1"`, `"abc"` with `INVALID_NUMBER`; `STRING_TO_BOOLEAN` accepts `true/false/yes/no/y/n/1/0/t/f` any case, rejects `"maybe"` with `INVALID_BOOLEAN`; `PARSE_DATE(MM/DD/YYYY, "02/29/2024") = "2024-02-29"`; `PARSE_DATE(MM/DD/YYYY, "02/29/2023")` is `INVALID_DATE`; `PARSE_DATE(DD/MM/YYYY, "31/01/2024") = "2024-01-31"`.
  - validate (no transforms): NUMBER accepts `"-12.5"` -> `-12.5`; DATE accepts `"2024-01-31"`, rejects `"2024-13-01"`; BOOLEAN accepts `"true"`/`"false"` only; EMAIL rejects `"bob@"`, accepts `"a.b+c@d.io"`; boolean value into NUMBER field is `TYPE_MISMATCH`; `""` in required field is `REQUIRED_MISSING`, in optional field gives `null` with no error.
  - processRow: ragged row -> exactly one `MALFORMED_ROW`; error `rowNumber` echoes input; `sourceColumn` is the mapped header.
  - normalize: `normalizeUnique("EMAIL", "Bob@X.com") === normalizeUnique("EMAIL", "bob@x.com")`; `normalizeUnique("NUMBER", 1.50) === "1.5"`; empty -> null.
  - suggest: headers `["E-mail", "Full Name"]` with fields `email` (label "Email") and `full_name` map both; a header is never mapped twice.
  - Review Focus 2: with TRIM then EMAIL type, `" Bob@x.com"` and `"bob@x.com"` normalize equal.
- [ ] **Step 2: Implement.** Dates validated by constructing `Date.UTC` and checking the parts round-trip. Email regex: `^[^\s@]+@[^\s@]+\.[^\s@]+$`.
- [ ] **Step 3: Run** `pnpm test`. Expected: PASS.
- [ ] **Step 4: Leave changes unstaged.**

### Task 8: Storage, CSV reader, and streaming upload

**Owner:** agent-workflow:backend
**Reviewers:** agent-workflow:code-reviewer, agent-workflow:security-reviewer, agent-workflow:performance-reviewer

**Files:**
- Create: `apps/api/src/storage/storage.service.ts`, `apps/api/src/pipeline/csv.ts` + `csv.spec.ts`, `apps/api/src/imports/{imports.module,imports.controller,imports.service,upload.ts}`, `apps/api/test/upload.spec.ts`, `apps/api/test/fixtures/` (small CSVs)
- Modify: `apps/api/package.json` only if a multipart parser is needed (`busboy` + `@types/busboy`; Express 5 has none built in; justify in report)

**Interfaces:**
- Produces:
  - `StorageService`: `upload(key: string, body: Readable): Promise<void>` (lib-storage `Upload`), `getStream(key: string): Promise<Readable>`, `delete(key: string): Promise<void>`. S3 client with `forcePathStyle: true` and `config.s3.endpoint`.
  - `csv.ts`: `readCsv(input: Readable): { headers: Promise<string[]>; rows: AsyncIterable<{ rowNumber: number; cells: string[] }> }` using `csv-parse` with `bom: true`, `relax_column_count: true`, `skip_empty_lines: true`; first record is headers (trimmed); `rowNumber` starts at 2 and counts records. `assertHeaders(headers: string[]): void` throws `CsvFormatError(message)` for empty header row, blank header, duplicate header after trim.
  - Import key in S3: `orgs/<orgId>/imports/<importId>.csv`.
- Route: `POST /api/orgs/:orgId/imports` multipart fields `datasetId` then `file` (any role). Flow (spec section 9 "Upload"): check dataset belongs to org (404 otherwise); filename must end `.csv` (422 `INVALID_FILE`); create Import `DRAFT` row; pipe the file stream through a byte counter into both `StorageService.upload` and `readCsv`; collect headers, first 20 rows, row count; abort on `> config.importMaxFileBytes` (413 `FILE_TOO_LARGE`) or `> config.importMaxRows` (422 `TOO_MANY_ROWS`) or zero data rows / header errors / parse error (422 `INVALID_FILE` with message). On any failure delete the object and the Import row. Response 201: `{ id, fileName, fileSize, headers, sampleRows: string[][], rowCount, suggestedConfig: ImportConfig }` (from `suggestMappings`).

- [ ] **Step 1: Unit tests** `csv.spec.ts`: BOM stripped from first header; CRLF file gives same rows as LF; quoted field `"a, b"` and a quoted field with an embedded newline stay one cell, and the following record's `rowNumber` is still sequential (Review Focus 1); headers `[" Email", "Email "]` -> `CsvFormatError` duplicate; blank header -> error.
- [ ] **Step 2: API tests** `upload.spec.ts`: happy path returns headers, 20 sample rows max, rowCount, and the object exists in the test bucket; file over size (set `config.importMaxFileBytes` small in the test) is 413 and no object/Import remains; rows over limit is 422; empty file, header-only file, duplicate headers, and a 2 KB random-bytes file named `x.csv` each return 422 with a non-empty `message` and leave no object (Review Focus 5); `.txt` name is 422; another org's datasetId is 404.
- [ ] **Step 3: Implement.** Never buffer the whole file: verify by reading the code path, and the perf reviewer checks memory on the 100k fixture generated in-test (`samples` script comes in Task 24; generate inline here).
- [ ] **Step 4: Run** `pnpm test && pnpm test:int`. Expected: PASS.
- [ ] **Step 5: Leave changes unstaged.**

### Task 9: Draft config, sample preview, and mapping templates

**Owner:** agent-workflow:backend
**Reviewers:** agent-workflow:code-reviewer, agent-workflow:security-reviewer

**Files:**
- Create: `apps/api/src/imports/config.schema.ts` (zod for `ImportConfig`), `apps/api/src/templates/{templates.module,templates.controller,templates.service}.ts`, `apps/api/test/drafts.spec.ts`, `apps/api/test/templates.spec.ts`
- Modify: `apps/api/src/imports/imports.controller.ts`, `imports.service.ts`

**Interfaces:**
- Consumes: Task 7 `processRow`, `ImportConfig`; Task 8 `StorageService`, `readCsv`.
- Produces: `validateConfig(config: ImportConfig, headers: string[], fields: FieldDef[]): string[]` (problems: unknown fieldKey, sourceColumn not in headers, required field unmapped, same field mapped twice; empty = ok).
- Routes:
  - `PUT /api/orgs/:orgId/imports/:id/config {config}`: allowed in `DRAFT | VALIDATED` (else 409 `INVALID_STATE`); problems -> 400 `INVALID_CONFIG` with `details: string[]`; saving sets status back to `DRAFT` and clears `validRows/invalidRows` and VALIDATION errors.
  - `POST /api/orgs/:orgId/imports/:id/preview {config}` -> `{ rows: [{ rowNumber, values, errors }] }` for the first 20 rows, re-read from S3 (sample is not stored). No DB uniqueness check.
  - Templates: `GET /api/orgs/:orgId/datasets/:datasetId/templates`, `POST ... {name, config}` (name unique per dataset: 409 `NAME_TAKEN`), `DELETE .../templates/:templateId`. Any role. Applying a template is client-side (Task 21): the client drops mappings whose `sourceColumn` is not in the file and shows the notice.

- [ ] **Step 1: API tests** (fail first): config with unmapped required field is 400 listing the field; config on a `PENDING` import is 409; saving config on `VALIDATED` resets it to `DRAFT`; preview returns transformed values and per-row errors for a fixture with a bad email on row 3 (`rowNumber: 3`); templates CRUD and cross-org template access is 404.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run** `pnpm test:int`. Expected: PASS.
- [ ] **Step 4: Leave changes unstaged.**

### Task 10: Queue and validation job

**Owner:** agent-workflow:backend
**Reviewers:** agent-workflow:code-reviewer, agent-workflow:performance-reviewer

**Files:**
- Create: `apps/api/src/queue/import-queue.ts`, `apps/api/src/jobs/validation.job.ts`, `apps/api/src/jobs/processor.ts`, `apps/api/test/validation-job.spec.ts`, `apps/api/test/fixtures/every-error.csv`
- Modify: `apps/api/src/worker.ts` (use `processor.ts`), `apps/api/src/imports/imports.controller.ts`, `imports.service.ts`

**Interfaces:**
- Consumes: Tasks 7, 8, 9.
- Produces:
  - `ImportQueue` (Nest provider wrapping one BullMQ `Queue("imports")`): `enqueueValidate(importId: string): Promise<void>` (jobId `import.<id>.validate.<Date.now()>`, attempts 1), `enqueueRun(importId: string, seq: number): Promise<void>` (jobId `import.<id>.run.<seq>`, `attempts: config.importJobAttempts`, `backoff: { type: "exponential", delay: config.importJobBackoffMs }`), `removeRun(importId: string, seq: number): Promise<boolean>` (true if the waiting job was removed).
  - `runValidation(importId: string, deps: JobDeps): Promise<void>` where `type JobDeps = { prisma: PrismaService; storage: StorageService; config: typeof config }`.
  - `processor.ts`: `createProcessor(deps): (job: Job) => Promise<void>` dispatching job name `"validate"` -> `runValidation`, `"run"` -> `runImport` (Task 11).
- Route: `POST /api/orgs/:orgId/imports/:id/validate`: transition `DRAFT -> VALIDATING` with `updateMany({ where: { id, orgId, status: DRAFT } })`; count 0 -> 409 `INVALID_STATE`; requires saved config with no problems (400 `INVALID_CONFIG`). Then enqueue.
- `runValidation` behavior (spec section 9 "Validation job"): delete prior VALIDATION errors; stream rows; `processRow`; in-file duplicate `Set` per unique field keyed on `normalizeUnique`; every 1,000 rows one query against `RecordUniqueValue` for the chunk's values (`UNIQUE_VIOLATION`); insert errors in batches with `createMany`; update `processedRows` per chunk; also every chunk re-check the Import still exists (stop quietly if deleted); finish with `validRows`, `invalidRows`, `validatedAt`, status `VALIDATED`. On throw: status `DRAFT`, `lastError` set, rethrow.
- A row is invalid if it has at least one error; `invalidRows` counts rows, not errors.

- [ ] **Step 1: Integration tests** `validation-job.spec.ts` calling `runValidation` directly (no worker): `every-error.csv` produces exactly the expected `(rowNumber, errorType)` pairs (one row per error type in spec section 9, including `DUPLICATE_IN_FILE` on the second occurrence only and `UNIQUE_VIOLATION` against a pre-inserted record); counts `validRows`/`invalidRows` match; re-running replaces errors (no doubles); deleted draft mid-run stops without throwing; a thrown storage error leaves status `DRAFT` with `lastError`.
- [ ] **Step 2: API test**: `POST validate` twice quickly -> one 202 and one 409 `INVALID_STATE`, exactly one job in the queue (Review Focus 4, validate half).
- [ ] **Step 3: Implement**, then wire `worker.ts` to `createProcessor`.
- [ ] **Step 4: Run** `pnpm test:int`. Expected: PASS.
- [ ] **Step 5: Leave changes unstaged.**

### Task 11: Import job, confirm, cancel, retry

**Owner:** agent-workflow:backend
**Reviewers:** agent-workflow:code-reviewer, agent-workflow:performance-reviewer

**Files:**
- Create: `apps/api/src/jobs/import.job.ts`, `apps/api/test/import-job.spec.ts`
- Modify: `apps/api/src/jobs/processor.ts`, `apps/api/src/imports/imports.controller.ts`, `imports.service.ts`

**Interfaces:**
- Consumes: Task 10 `ImportQueue`, `JobDeps`, `runValidation` output.
- Produces: `runImport(importId: string, deps: JobDeps & { hooks?: { afterBatchCommit?: (batchIndex: number) => void | Promise<void> } }): Promise<void>`. The hook exists only for tests to inject failures and cancellations between batches.
  - Processor wiring: on the job's final failed attempt (`job.attemptsMade >= job.opts.attempts`), set `FAILED` with `lastError`; earlier attempts just rethrow.
- Routes:
  - `POST /api/orgs/:orgId/imports/:id/confirm`: `VALIDATED -> PENDING` via conditional `updateMany` (409 `INVALID_STATE` otherwise; 409 `NOTHING_TO_IMPORT` if `validRows = 0`), sets `queuedAt`, `processedRows = 0`, increments `importRunSeq`, enqueues `run` with that seq.
  - `POST /api/orgs/:orgId/imports/:id/cancel`: `PENDING` -> `removeRun` then `CANCELLED` + `finishedAt`; `PROCESSING` -> set `cancelRequestedAt` (status stays PROCESSING until the worker stops); anything else 409 `INVALID_STATE`.
  - `POST /api/orgs/:orgId/imports/:id/retry`: only `FAILED` -> `PENDING`, increment `importRunSeq`, enqueue; else 409.
- `runImport` algorithm (spec section 9 "Import job"), per batch of `config.importBatchSize` source rows after `checkpointRow` (valid and invalid alike, so the checkpoint is a plain row number), in one `prisma.$transaction`:
  1. re-read `cancelRequestedAt`; if set: status `CANCELLED`, `finishedAt`, return.
  2. `SELECT pg_advisory_xact_lock(hashtext($datasetId))`.
  3. look up existing `RecordUniqueValue` for the batch's normalized values; clashing rows get an `IMPORT`-phase `UNIQUE_VIOLATION` error and are skipped.
  4. `INSERT ... ON CONFLICT ("importId","rowNumber") DO NOTHING RETURNING id, "rowNumber"` for the rest, then insert their unique values.
  5. update `successCount += inserted`, `failedCount += clashes + invalid rows in this batch`, `processedRows += batch size`, `checkpointRow = last row number of the batch`, and `UPDATE "Dataset" SET "recordCount" = "recordCount" + <inserted>` with raw SQL (so `updatedAt` does not move), where `inserted` is the row count returned by step 4's `RETURNING`, not the batch size. The records page and the dataset lock banner read this counter (Task 6).
  Rows with VALIDATION errors are skipped by re-running `processRow` (deterministic, spec section 9). At the end: `COMPLETED` if `failedCount = 0`, else `COMPLETED_WITH_ERRORS`, plus `finishedAt`. On entry set `PROCESSING` and `startedAt` (only if not already set).

- [ ] **Step 1: Integration tests** `import-job.spec.ts` (each prepares a VALIDATED import through `runValidation`), using `IMPORT_BATCH_SIZE` = 10 and a 55-row fixture:
  - `imports valid rows and records final counts` (`successCount + failedCount === rowCount`, status `COMPLETED_WITH_ERRORS`).
  - **idempotency:** hook throws after batch 2 commits; call `runImport` again; record count equals valid rows, no duplicate `(importId, rowNumber)`, `checkpointRow` advanced past batch 2 before the retry, and `Dataset.recordCount` equals `count(*)` of the dataset's records (also asserted after the manual-retry and save-time-clash tests).
  - **manual retry from FAILED:** set status FAILED after the injected failure, `POST retry`, run the job; same no-duplicate assertions.
  - **cancel during PROCESSING:** hook calls the cancel endpoint after batch 1; result `CANCELLED`, records = batch 1 rows only.
  - **cancel PENDING:** confirm then cancel before any worker runs; `CANCELLED`, queue has no waiting job.
  - **save-time clash:** two imports with overlapping unique emails, both validated before either runs; run both; the second gets `IMPORT`-phase `UNIQUE_VIOLATION`s and the `RecordUniqueValue` table has no duplicates.
  - **double confirm** (Review Focus 4): two parallel `POST confirm` -> one 202, one 409, one job.
  - **retry on non-FAILED** is 409; **cancel on COMPLETED** is 409.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Worker smoke test:** start infra and `pnpm --filter @databridge/api dev:worker`, run one import end to end through the API with Supertest or curl, and paste the worker log lines in the report.
- [ ] **Step 4: Run** `pnpm test:int`. Expected: PASS.
- [ ] **Step 5: Leave changes unstaged.**

### Task 12: Import history, detail, errors, failed-rows CSV, draft delete

**Owner:** agent-workflow:backend
**Reviewers:** agent-workflow:code-reviewer, agent-workflow:security-reviewer, agent-workflow:performance-reviewer

**Files:**
- Create: `apps/api/test/results.spec.ts`
- Modify: `apps/api/src/imports/imports.controller.ts`, `imports.service.ts`

**Interfaces:**
- Routes:
  - `GET /api/orgs/:orgId/imports?status=&datasetId=&from=&to=&page=1&pageSize=20` -> `{ items, total, page, pageSize }`; only statuses PENDING and later (spec section 7); `status` may repeat; `from`/`to` are ISO dates on `createdAt` (inclusive day bounds). Item: `{ id, datasetId, datasetName, fileName, status, rowCount, successCount, failedCount, createdBy: { id, name }, createdAt, finishedAt }`.
  - `GET /api/orgs/:orgId/imports/:id` -> full Import row (all counters, timings, config, headers, `lastError`, `cancelRequestedAt`) plus `datasetName`. Polled every 2 s, so it is one indexed query plus the dataset name join, no counts over errors.
  - `GET /api/orgs/:orgId/imports/:id/errors?page=1&pageSize=50&errorType=` -> `{ items: RowError[] (ordered by rowNumber), total, breakdown: { [errorType]: count } }`.
  - `GET /api/orgs/:orgId/imports/:id/failed-rows.csv`: streams `text/csv` with `Content-Disposition: attachment; filename="<original>-failed-rows.csv"`; columns = original headers + `_row_number` + `_errors`; built by merging the S3 row stream with errors read in `rowNumber` order (cursor pages of 1,000), messages joined with `"; "` using `formatError`. 409 `INVALID_STATE` for drafts.
  - `DELETE /api/orgs/:orgId/imports/:id`: only `DRAFT | VALIDATING | VALIDATED`; deletes the S3 object and the row (errors cascade). Else 409.

- [ ] **Step 1: API tests** (fail first): history filters by status, datasetId and date range, excludes drafts, paginates; detail of another org's import is 404; errors breakdown counts match `every-error.csv`; failed-rows CSV parses back (with `csv-parse` in the test) to exactly the failed row numbers, original cell values intact, `_errors` contains the formatted message for a known row; CSV escaping survives a cell containing `,` and `"`; deleting a PENDING import is 409; deleting a draft removes its S3 object.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run** `pnpm test:int`. Expected: PASS.
- [ ] **Step 4: Leave changes unstaged.**

### Task 13: Dashboard API

**Owner:** agent-workflow:backend
**Reviewers:** agent-workflow:code-reviewer, agent-workflow:performance-reviewer

**Files:**
- Create: `apps/api/src/dashboard/{dashboard.module,dashboard.controller,dashboard.service}.ts`, `apps/api/test/dashboard.spec.ts`

**Interfaces:**
- Route `GET /api/orgs/:orgId/dashboard` -> 
  ```ts
  { totals: { total: number; completed: number; completedWithErrors: number; failed: number; inProgress: number; cancelled: number; recordsProcessed: number },
    activity: { date: string /* YYYY-MM-DD UTC */; completed: number; completedWithErrors: number; failed: number; cancelled: number; inProgress: number }[] /* exactly 30 entries, oldest first, zero-filled */,
    recent: ImportListItem[] /* last 5, same shape as Task 12 items */ }
  ```
  `inProgress = PENDING + PROCESSING`. Only PENDING and later count. `recordsProcessed = SUM(processedRows)`. Two SQL aggregate queries (totals with `COUNT(*) FILTER`, activity with `generate_series` left join) plus the recent query.

- [ ] **Step 1: API test**: seed imports across statuses and days (including one in another org and one DRAFT); assert exact totals, 30 activity entries, zero-filled gaps, other org and drafts excluded.
- [ ] **Step 2: Implement. Step 3: Run** `pnpm test:int`, expected PASS. **Step 4: Leave changes unstaged.**

### Task 14: Cross-tenant and RBAC matrix tests

**Owner:** agent-workflow:test-engineer
**Reviewers:** agent-workflow:code-reviewer, agent-workflow:security-reviewer

**Files:**
- Create: `apps/api/test/tenant-isolation.spec.ts`, `apps/api/test/rbac.spec.ts`

**Interfaces:**
- Consumes: every route from Tasks 4 to 13; `createTestApp`, `registerUser`, `addMember`.

- [ ] **Step 1:** `tenant-isolation.spec.ts`: build org A with one of every resource (dataset, template, draft import, completed import with errors) and user B in org B. Enumerate routes from the Nest router at runtime (`app.getHttpAdapter().getInstance().router` stack, or `DiscoveryService` + `PATH_METADATA`), keep those whose path starts with `/api/orgs/:orgId`, substitute A's ids, call each as B. Assert 404 for every one, and a DB snapshot (row counts per table plus A's import statuses) is unchanged. Include a hard-coded expected route count so a new route not covered by a fixture id fails the test with the route's path in the message.
- [ ] **Step 2:** `rbac.spec.ts`: one assertion per row of the spec section 8 matrix, for each of OWNER, ADMIN, MEMBER.
- [ ] **Step 3: Run** `pnpm test:int`. Expected: PASS (if a route leaks, report it as a blocker against its task instead of patching it here).
- [ ] **Step 4: Leave changes unstaged.**

---

## Phase B: Frontend

All frontend tasks: read `docs/agent-context/design-system.md` and the brief named in the task; screenshots at 390 px and 1440 px in the report; data via TanStack Query against `/api/*`; forms via react-hook-form + zod; role-gated actions hidden for roles that can't use them (design-system decision); every list has loading, empty and error states.

### Task 15: Brief: app shell, auth, invitations, profile, org settings, members

**Owner:** agent-workflow:ui-designer
**Reviewers:** agent-workflow:ui-ux-reviewer

**Files:** Create `docs/agent-context/briefs/shell-auth-org.md` covering: sidebar nav (Dashboard, Datasets, Imports, Members, Settings), top bar with org selector and user menu, `/login`, `/register`, `/invite/[token]` (all states from spec section 8: logged out, logged in matching, mismatch, expired/revoked/used), `/profile`, `/orgs/[orgId]/settings`, `/orgs/[orgId]/members` (members table, role select, remove, invitations table with create dialog that shows the copyable link once).

- [ ] Write the brief. Leave unstaged.

### Task 16: App shell, auth pages, invite acceptance, profile

**Owner:** agent-workflow:frontend
**Reviewers:** agent-workflow:code-reviewer, agent-workflow:ui-ux-reviewer, agent-workflow:security-reviewer, agent-workflow:performance-reviewer

**Files:** Create under `apps/web/src/`: `lib/api.ts`, `app/providers.tsx`, `app/(auth)/login/page.tsx`, `app/(auth)/register/page.tsx`, `app/invite/[token]/page.tsx`, `app/(app)/orgs/[orgId]/layout.tsx` (shell), `app/(app)/profile/page.tsx`, `components/app-shell/*`, `middleware.ts` (or Next 16's equivalent `proxy.ts`; check the installed version's docs).

**Interfaces:**
- Produces: `api<T>(path: string, init?: RequestInit): Promise<T>` in `lib/api.ts` that prefixes `/api`, sends JSON, throws `ApiError { status: number; code: string; message: string; details?: unknown }`; on 401 redirects to `/login?next=<current path>`. Query keys: `["me"]`, `["org", orgId]`, `["datasets", orgId]`, `["imports", orgId, filters]`, `["import", orgId, id]`, `["dashboard", orgId]`.
- Routing: `/` redirects to `/orgs/<lastOrgId>/dashboard` when logged in, else `/login`. The middleware/proxy only checks cookie presence for redirects; the API stays the authority. `next` param only accepts same-origin relative paths starting with `/` and not `//` (open-redirect guard).
- Invite page: logged-out visitors get login/register links carrying `next=/invite/<token>` and the email pre-filled and locked on register.

- [ ] Implement per brief. Verify: `pnpm lint && pnpm typecheck`; manual run with API: register, logout, login, switch org (after accepting an invite), change password. Screenshots 390/1440. Leave unstaged.

### Task 17: Organization settings and members pages

**Owner:** agent-workflow:frontend
**Reviewers:** agent-workflow:code-reviewer, agent-workflow:ui-ux-reviewer

**Files:** Create `apps/web/src/app/(app)/orgs/[orgId]/settings/page.tsx`, `.../members/page.tsx`, `components/members/*`.

- [ ] Implement per `docs/agent-context/briefs/shell-auth-org.md`: rename org (OWNER), members table with role change and remove (rules mirrored from spec section 8, server errors shown inline), invitations list with status badges, create-invite dialog showing `window.location.origin + url` with a copy button, revoke with confirm dialog. Verify lint, typecheck, screenshots. Leave unstaged.

### Task 18: Brief: datasets

**Owner:** agent-workflow:ui-designer
**Reviewers:** agent-workflow:ui-ux-reviewer

**Files:** Create `docs/agent-context/briefs/datasets.md`: datasets list, create dataset (name, description, field editor rows: key, label, type, required, unique, reorder), dataset detail tabs (Schema with lock banner explaining `SCHEMA_LOCKED` reasons, Records table with dynamic columns and pagination, Templates list with delete).

- [ ] Write the brief. Leave unstaged.

### Task 19: Datasets pages

**Owner:** agent-workflow:frontend
**Reviewers:** agent-workflow:code-reviewer, agent-workflow:ui-ux-reviewer, agent-workflow:performance-reviewer

**Files:** Create `apps/web/src/app/(app)/orgs/[orgId]/datasets/page.tsx`, `.../datasets/new/page.tsx`, `.../datasets/[datasetId]/page.tsx`, `components/datasets/*` (field editor shared by create and schema tab).

- [ ] Implement per brief against Task 6 and Task 9 routes. Field key auto-derived from label (`snake_case`), editable while unlocked. Locked controls disabled with the reason shown. Verify lint, typecheck, screenshots, records table with 100+ rows paginates. Leave unstaged.

### Task 20: Brief: import wizard, import history and detail, dashboard

**Owner:** agent-workflow:ui-designer
**Reviewers:** agent-workflow:ui-ux-reviewer

**Files:** Create `docs/agent-context/briefs/imports-dashboard.md`: wizard stepper (dataset, upload drop zone, preview, map and transform with per-field transform chain editor and PARSE_DATE format select, validate with progress, review summary with error breakdown and paginated errors, confirm), history table with filters (status multi-select, dataset, date range), detail page with live progress, stats, timings, error table, Cancel/Retry/Download, dashboard stat tiles, activity chart, recent imports.

- [ ] Write the brief. Leave unstaged.

### Task 21: New import wizard

**Owner:** agent-workflow:frontend
**Reviewers:** agent-workflow:code-reviewer, agent-workflow:ui-ux-reviewer, agent-workflow:security-reviewer, agent-workflow:performance-reviewer

**Files:** Create `apps/web/src/app/(app)/orgs/[orgId]/imports/new/page.tsx`, `components/import-wizard/*`.

**Interfaces:** Consumes Task 8 upload response, Task 9 config/preview/templates, Task 10 validate, Task 11 confirm, Task 12 errors and draft delete. The draft id lives in the URL (`?draft=<id>`) so a refresh resumes the draft; "Discard" calls draft delete.

- [ ] Implement per brief. Client-side checks mirror the server (`.csv` extension, size limit shown from a constant matching the default 20 MB; the server stays the authority). Template apply drops mappings whose column is missing and shows which. Validation step polls `GET /imports/:id` every 2 s while `VALIDATING`. Confirm disabled when `validRows = 0`. After confirm, navigate to the detail page. Verify lint, typecheck, a manual run with `every-error.csv`, screenshots. Leave unstaged.

### Task 22: Import history and detail pages

**Owner:** agent-workflow:frontend
**Reviewers:** agent-workflow:code-reviewer, agent-workflow:ui-ux-reviewer, agent-workflow:performance-reviewer

**Files:** Create `apps/web/src/app/(app)/orgs/[orgId]/imports/page.tsx`, `.../imports/[importId]/page.tsx`, `components/imports/*` (including `ImportStatusBadge` from the design system).

- [ ] Implement per brief: filters synced to URL search params; detail polls every 2 s only while status is non-terminal (`refetchInterval` returns `false` when terminal); progress bar `processedRows / rowCount`; Cancel (PENDING, PROCESSING) and Retry (FAILED) buttons; download link to `failed-rows.csv` when `failedCount > 0`. Verify lint, typecheck, screenshots of PROCESSING and COMPLETED_WITH_ERRORS states. Leave unstaged.

### Task 23: Dashboard page

**Owner:** agent-workflow:frontend
**Reviewers:** agent-workflow:code-reviewer, agent-workflow:ui-ux-reviewer, agent-workflow:performance-reviewer

**Files:** Create `apps/web/src/app/(app)/orgs/[orgId]/dashboard/page.tsx`, `components/dashboard/*`; add shadcn `chart` (installs Recharts).

- [ ] Implement per brief against Task 13: stat tiles for each `totals` key, stacked 30-day activity chart with legend and screen-reader summary, recent imports list. Verify lint, typecheck, screenshots with seeded data. Leave unstaged.

---

## Phase C: Demo, end to end, CI

### Task 24: Seed data, samples, Compose migrations, README

**Owner:** agent-workflow:database
**Reviewers:** agent-workflow:code-reviewer, agent-workflow:security-reviewer

**Files:** Create `apps/api/prisma/seed.ts`, `samples/customers-clean.csv`, `samples/customers-messy.csv` (triggers every error type), `samples/generate-large.mjs` (writes 100,000 rows to `samples/customers-100k.csv`, gitignored); Modify `apps/api/package.json` (`db:seed`), `docker-compose.yml` (api runs `prisma migrate deploy` before start; include the Prisma CLI in the image or a one-shot `migrate` service), `README.md` (quick start, demo login, architecture diagram in Mermaid, how idempotency and tenant isolation work, test commands), `.gitignore`.

- [ ] Seed per spec section 14: user `demo@databridge.local`, org "Acme Corp", Customers (unique email) and Products (unique SKU, NUMBER price, BOOLEAN active, DATE launched) datasets, one template. Seed is idempotent (upserts). Verify: `docker compose down -v && docker compose up --build`, then `pnpm --filter @databridge/api db:seed`, log in as demo, run the messy sample through the full flow. Paste outputs. Leave unstaged.

### Task 25: Playwright end to end and full CI

**Owner:** agent-workflow:test-engineer
**Reviewers:** agent-workflow:code-reviewer

**Files:** Create `apps/web/playwright.config.ts`, `apps/web/e2e/import-flow.spec.ts`, `apps/web/e2e/invite-flow.spec.ts`, `apps/web/e2e/fixtures/*.csv`; Modify `apps/web/package.json` (`test:e2e`), root `package.json`, `.github/workflows/ci.yml` (e2e job: build and start api, worker and web against service containers, `playwright install --with-deps chromium`, upload traces on failure), `README.md` (CI badge placeholder using the repo path once a remote exists).

- [ ] **Step 1:** `import-flow.spec.ts` (spec section 11 (a)): register a fresh user, create a dataset, upload the messy fixture, map (accept suggestions), set a PARSE_DATE format, validate, see the invalid count, confirm, wait for "Completed with errors", open details, download failed rows and assert the file's row count. Select by role and the design-system labels, never by enum names.
- [ ] **Step 2:** `invite-flow.spec.ts` (b): owner creates an ADMIN invite, copies the link, a second browser context registers through it with the locked email, lands in the org, sees the Members page.
- [ ] **Step 3: Run** `pnpm --filter web test:e2e` locally against the running stack. Expected: 2 passed. Leave unstaged.

---

## Final review (orchestrator)

After Task 25: `git diff --cached` plus `git diff` to `final.diff`, then `agent-workflow:security-reviewer` and `agent-workflow:performance-reviewer` in parallel; run `pnpm lint && pnpm typecheck && pnpm test && pnpm test:int && pnpm --filter web test:e2e` and paste results. Hand-off: everything staged, nothing committed.
