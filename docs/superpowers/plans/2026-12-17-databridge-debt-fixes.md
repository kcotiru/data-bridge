# DataBridge debt fixes (draft)

Source: the debt and "Minor (deferred)" entries in `.superpowers/sdd/2026-12-08-databridge-mvp/progress.md`, after the MVP final review (2026-12-17). Each item has a proposed fix, its size (S under a day of agent work, M one task, L several tasks), and the owner and reviewers it would get under task routing.

Nothing here is started. Pick batches; each batch runs as its own task with the usual review loop.

## Open decision first

**Initial JS budget.** You approved about 230 KB. `perf-budget.md` now says 330 KB, because org routes are still at 311 to 327 KB after the three trims. Either keep 330 KB, or set 230 KB and take item P2.1 below to get there.

## Batch 1: security and data safety (recommended first)

| # | Debt | Proposed fix | Size | Owner / reviewers |
|---|---|---|---|---|
| S1 | Seed has no target guard: run against production, it creates an OWNER whose password is in the public README. | `seed.ts` refuses to run unless the `DATABASE_URL` host is `localhost`, `127.0.0.1` or `postgres`, or `ALLOW_DEMO_SEED=1` is set. Wrap the org create and the membership upsert in one `$transaction` while there. | S | backend / code, security |
| S2 | Body-less POSTs (validate, confirm, cancel, retry, accept, logout) rely on SameSite=Lax alone. | Apply the existing Sec-Fetch-Site gate in `json-only.middleware.ts:17` to every non-GET request, not only upload. Keep the missing-header pass-through for non-browser clients. | S | backend / code, security |
| S3 | A password change keeps the current session; expired sessions are never purged; login has no dummy hash for unknown emails (timing leak of which emails exist). | On password change, delete every other session of the user. Purge expired sessions on login (one `deleteMany` with a date filter). Run `argon2.verify` against a fixed dummy hash when the email is unknown. | S | backend / code, security |
| S4 | No throttle on upload, preview or invite routes. | `@Throttle` per user on upload (10/min), preview (30/min, if not already), invite create and accept (10/min). Reuse the CSV route's pattern. | S | backend / code, security |
| S5 | Formula variants pass the CSV guard: leading space or newline, and full-width `＝ ＋ － ＠`. | In `csvSafe`, test the first non-whitespace character and add U+FF1D, U+FF0B, U+FF0D, U+FF20 to the class. First check in Excel, LibreOffice and Sheets which of these actually evaluate, so the rule stays no wider than needed. | S | backend / code, security |
| S6 | CI token has default permissions; actions pinned by tag. | Add `permissions: contents: read` at the top of `ci.yml`; pin each action to a commit SHA with the tag in a comment. | S | worker / security |
| S7 | Postgres, Redis and MinIO in compose listen on all interfaces with default credentials. | Bind their host ports to `127.0.0.1` the way the api already is. | S | worker / security |
| S8 | `proxyClientMaxBodySize` (21 MB) applies to every request, so any request can make Next buffer 21 MB. | First check whether excluding `/api` from the `proxy.ts` matcher stops the buffering in this Next version. If it does, drop the setting. If not, upload straight from the browser to the API origin for that one route. | M | frontend / code, security, performance |
| S9 | Two dev-only audit findings: `effect` (high, via `@prisma/config`) and `minimatch` (low, via `@nestjs/cli`). | Bump the parents when patched releases exist; otherwise a `pnpm.overrides` pin to the fixed versions. Not shipped to production either way. | S | worker / security |

## Batch 2: correctness and product gaps

| # | Debt | Proposed fix | Size | Owner / reviewers |
|---|---|---|---|---|
| C1 | Concurrent edits to a dataset are last-write-wins. | Add `Dataset.version Int @default(0)`, bumped on every PATCH and fields PUT. The client sends the version it loaded; a mismatch returns 409 `STALE_DATASET`. The Schema tab shows "Someone else saved changes" with a reload action, reusing `refreshDraft`. | M | database, then backend, then frontend / db, code, ui-ux |
| C2 | Members cannot find a VALIDATED draft they abandoned, and it keeps the dataset schema locked (brief gap 3). | History accepts `DRAFT` and `VALIDATED` when filtered to the caller's own imports (`mine=1`), and the history page gets a "My drafts" filter that links to `/imports/new?importId=`. Show the lock banner's draft list to the draft's creator, not only Owners and Admins. | M | backend, then frontend / code, ui-ux, security |
| C3 | An enqueue timeout can leave an orphan job that runs against a re-validated import. | Put a `runId` (the import's `validatedAt` or a new attempt counter) in the job data; the worker exits early when it no longer matches the import row. | S | backend / code |
| C4 | No audit log for role changes, member removal, invite create and revoke, dataset, template and draft deletes. | One `AuditEvent` table (orgId, actorId, action, targetType, targetId, meta JSON, createdAt) written in the same transaction as each action. No UI in this batch; an Owner-only list can come later. | M | database, then backend / db, code, security |
| C5 | Dates group by UTC day in history filters and the dashboard chart. | Both endpoints accept an IANA `tz` parameter (validated against `Intl.supportedValuesOf("timeZone")`) and group with `AT TIME ZONE`. The client sends the browser's zone. Drop the "UTC days" labels. | M | backend, then frontend / code, performance |
| C6 | The import detail page doesn't name who started an import (brief gap 4). | Add `createdBy: { select: { name: true } }` to the detail query and one line in the meta row. | S | backend, frontend / code |
| C7 | A PENDING import after a retry shows "Still running". | Show "Queued for retry" when the status is PENDING and `startedAt` is set; matches the brief's status table. | S | frontend / code |
| C8 | `VALIDATION_FAILED` details are an array from ZodPipe but `{reason}` from datasets. | Standardise on `{ reason?, issues? }` in the exception filter and update the two web consumers. | S | backend, frontend / code |
| C9 | Template config strings containing NUL or lone surrogates reach Postgres and return 500. | Reuse the name refine on `fieldKey` and `sourceColumn` in `config.schema.ts`. | S | backend / code |
| C10 | Years 0000 to 0099 are rejected as INVALID_DATE. | Leave as is unless real data needs it; document the range in the README. | none | |
| C11 | Unsaved-changes guard gaps (org switcher, log out, browser Back). | Route the switcher and log out through the existing guard; Back needs a `popstate` interception that this Next version may not support cleanly, so check first. | M | frontend / code, ui-ux |

## Batch 3: performance

| # | Debt | Proposed fix | Size | Owner / reviewers |
|---|---|---|---|---|
| P1 | Initial JS 311 to 327 KB on org routes (only if you choose the 230 KB budget). | Load the org shell's heavy parts on demand: org switcher, dropdown menus and dialogs through `next/dynamic` on first open. Measure the root providers (React Query, sonner, base-ui) and lazy-load sonner's Toaster. Target the 230 KB line route by route. | L | frontend / code, performance, ui-ux |
| P2 | Mobile LCP 5.2 to 6.1 s on dashboard and import detail (also invite 3.7 s, profile 3.1 s, datasets/new 3.6 s): the main content waits for a client fetch after hydration. | Fetch the first data in the server component and pass it through React Query's `HydrationBoundary`, so tiles and the progress card paint with the HTML. Start with the dashboard and import detail, the two worst. | M | frontend / performance, code |
| P3 | The 100-field dataset page still has two long mount tasks (Lighthouse mobile 65). | Mount the 80 deferred rows in chunks of 20 with `startTransition`; virtualise only if that falls short. | S | frontend / performance |
| P4 | The errors breakdown `groupBy` re-runs on every page (133 to 526 ms at 1M errors). | Return the breakdown only on page 1, or as its own endpoint the client caches per import once the status is terminal. | S | backend / performance, code |
| P5 | Deep OFFSET paging on records, history and errors. | Keyset pagination on `(createdAt DESC, id)`, already marked `ponytail:` in the code. Only worth it once an org passes the 10k cap. | M | backend, frontend / performance, code |
| P6 | Import batch transaction runs through the Prisma client (half the 25 s per 100k rows is client CPU). | Run the batch insert on plain `pg` inside the same transaction. About 2x faster and halves the lock hold. | M | backend / performance, code |
| P7 | `createdById` foreign key is unindexed; `@@index([orgId, datasetId])` on templates is redundant. | One migration: add the index, drop the redundant one. | S | database / db |
| P8 | Members and pending invitations lists are unbounded; org GET has `staleTime 0`; duplicate viewport prefetches. | Cap both lists at 200 like datasets. Give the org query a 30 s `staleTime`. Turn off `prefetch` on the sidebar links that duplicate. | S | backend, frontend / performance |
| P9 | The FAILED-status skeleton on import detail still shifts (CLS 0.08). | Give the progress card a `min-height` equal to the tallest status layout at each breakpoint. | S | frontend / performance |

## Batch 4: tests, CI and tidying

| # | Debt | Proposed fix | Size | Owner / reviewers |
|---|---|---|---|---|
| T1 | `results.spec` deadline test is flaky under full-suite load; the dashboard test is flaky across midnight UTC. | Inject the clock (`vi.useFakeTimers` or a fixed `now`) in both. | S | test-engineer / code |
| T2 | e2e never reaches UNIQUE_VIOLATION at import time or TYPE_MISMATCH, and the PARSE_DATE pick equals the default. | Add a short second spec: import the clean file first, then a file that collides at import time; map one column with a wrong transform for TYPE_MISMATCH; pick a non-default date format. | S | test-engineer / code |
| T3 | The CI health poll doesn't cover the worker. | Have the worker log a ready line and poll for it, or add a tiny health endpoint to the worker process. | S | test-engineer / code |
| T4 | A bare `vitest` in apps/web collects the e2e specs. | Add `vitest.config.ts` with `exclude: ["e2e/**"]` and drop the CLI flag. | S | test-engineer / code |
| T5 | `next.config.ts` imports `MAX_FILE_BYTES` from the wizard's logic file, pulling zod into the config load. | Move the constant to `src/lib/limits.ts` and import it from both. | S | frontend / code |
| T6 | `register-form` still uses `router.replace` after `queryClient.clear()`. | Use `window.location.replace` like login, for one pattern. | S | frontend / code |
| T7 | Dashboard index migration's rollback header lacks the `_prisma_migrations` delete step. | Add the step to the comment. | S | database / db |

## Deliberately left alone

Accepted earlier as `ponytail:` limits or by ruling, with no change proposed: the 10k record and 200 list caps, template delete open to all roles, partial save copy, the deferred-render focus window on 100-field datasets, the 20-row first paint on very tall screens, no email verification (spec), and the remaining code-review nits (O(n²) rename lookup, duplicated lock SQL until a third caller, guard cap).

## Suggested order

1. Batch 1 (security), as one backend task plus one small worker task. About a day of agent work.
2. C1, C2 and C6 from Batch 2: the gaps a reviewer of the portfolio is most likely to hit.
3. P2 from Batch 3, then P1 only if you choose the 230 KB budget.
4. Batch 4 alongside any of the above; it is cheap.
