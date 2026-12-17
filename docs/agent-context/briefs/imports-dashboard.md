# Brief: import wizard, import history, import detail, dashboard

Plan task 20. Built by tasks 21 (`/orgs/[orgId]/imports/new`, `components/import-wizard/*`), 22 (`/orgs/[orgId]/imports`, `/orgs/[orgId]/imports/[importId]`, `components/imports/*`) and 23 (`/orgs/[orgId]/dashboard`, `components/dashboard/*`). Task 21 builds every shared piece in section 0 (the moves, `useImport`, `ImportProgress`, `ErrorsSection`, the maps and formatters, the `ActionBar` and `TablePagination` changes) because it needs them first; tasks 22 and 23 reuse them.

Follow `docs/agent-context/design-system.md` first (sections 7, 10, 11, 12 and 13 are written for these screens), then `briefs/shell-auth-org.md` section 0 (error envelope, generic copy, interaction states) and `briefs/datasets.md` section 0 (sticky action bar, unsaved-changes guard, URL contract). This brief only adds what those leave open. It adds no color, type, radius or shadow tokens. It records two design-system section 15 exceptions (wizard footer, container queries in the wizard) and widens one (the sticky bar's `scroll-padding` rule now also covers the wizard). Every route, field, status and error code named here exists in `apps/api/src/imports`, `apps/api/src/jobs`, `apps/api/src/dashboard`, `apps/api/src/templates` and `apps/api/src/datasets` as of this brief. Where the API falls short, section 6 says so with evidence.

Vocabulary, the same on every screen: **New import**, **Upload**, **Validate rows**, **Start import**, **Discard import**, **Cancel import**, **Retry import**, **Download failed rows**, **Save as template**. Statuses use the `ImportStatusBadge` labels (design-system section 7): Draft, Validating, Validated, Queued, Processing, Completed, Completed with errors, Failed, Cancelled.

---

## 0. Shared rules for these screens

### Where the dashboard lives

Task 23 owns `/orgs/[orgId]/dashboard` (`app/(app)/orgs/[orgId]/dashboard/page.tsx`). Until it lands, every path that "goes home" ends on the not-found page: register (`register-form.tsx:72`), invite accept (`invite-card.tsx:93`), `/` after login or after leaving an organization (`app/page.tsx:23`, `settings/page.tsx:191`), the org switcher (`org-switcher.tsx:48`) and the sidebar's Dashboard item. Nothing else in this brief depends on that page.

### API contracts consumed

All under `/api/orgs/:orgId`, every role (spec section 8: all members run, cancel and retry imports). Errors arrive as `{ statusCode, code, message, details? }`. A non-member, or another org's id, gets 404. Generic 429, network and 403 copy: shell brief section 0.

| Call | Success | Errors the UI handles |
|---|---|---|
| `GET /datasets` | `[{ id, name, description, recordCount, updatedAt, fieldCount }]` by name, first 200 | network |
| `GET /datasets/:id` | dataset with `fields: [{ id, key, label, type, required, unique, position }]` and `locked` | 404 |
| `POST /imports` multipart: `datasetId` field **first**, then `file` | 201 `{ id, fileName, fileSize, headers: string[], sampleRows: string[][] (at most 20, cells cut at 1,000 chars), rowCount, suggestedConfig }` | 413 `FILE_TOO_LARGE`; 422 `TOO_MANY_ROWS`; 422 `INVALID_FILE` (its `message` is written for users, `csv.ts:9`); 404 `NOT_FOUND` (dataset gone); 400 `VALIDATION_FAILED` |
| `PUT /imports/:id/config` `{ config }` | `{ id, status: "DRAFT", config }`. A `VALIDATED` draft goes back to `DRAFT` and loses its results. | 400 `INVALID_CONFIG` with `details: string[]` (`config.schema.ts:18`); 409 `INVALID_STATE` (not `DRAFT` or `VALIDATED`); 404 |
| `POST /imports/:id/preview` `{ config }` | `{ rows: [{ rowNumber, values: { [fieldKey]: string \| number \| boolean \| null }, errors: RowError[] }] }`, first 20 rows, no uniqueness check | 429 (30 a minute per user, `config.ts:36`); 409 `INVALID_STATE`; 422 `INVALID_FILE`; 404 |
| `POST /imports/:id/validate` | 202 `{ id, status: "VALIDATING" }` | 400 `INVALID_CONFIG` (`details: string[]`); 409 `INVALID_STATE`; 503 `QUEUE_UNAVAILABLE` (the draft is back to `DRAFT`) |
| `POST /imports/:id/confirm` | 202 `{ id, status: "PENDING" }` | 409 `NOTHING_TO_IMPORT` (`validRows` 0); 409 `INVALID_STATE`; 503 `QUEUE_UNAVAILABLE` (back to `VALIDATED`) |
| `POST /imports/:id/cancel` | 200 `{ id, status }`: `"CANCELLED"` from `PENDING` or `FAILED`; `"PROCESSING"` from `PROCESSING` (cancel requested, `cancelRequestedAt` set, the worker stops after the current batch) | 409 `INVALID_STATE` (any other status) |
| `POST /imports/:id/retry` | 202 `{ id, status: "PENDING" }`, resumes after `checkpointRow` | 409 `INVALID_STATE` (not `FAILED`); 503 `QUEUE_UNAVAILABLE` |
| `DELETE /imports/:id` | 204. Drafts only: `DRAFT`, `VALIDATING`, `VALIDATED` | 409 `INVALID_STATE`; 404 |
| `GET /imports?status=&status=&datasetId=&from=&to=&page=&pageSize=` | `{ items, total, page, pageSize }`, newest first. Item: `{ id, datasetId, datasetName, fileName, status, rowCount, successCount, failedCount, createdBy: { id, name }, createdAt, finishedAt }`. Only `PENDING` and later. | 400 `VALIDATION_FAILED`: a status outside the six, a non-UUID `datasetId`, a malformed date, `from` after `to`, `page` over 10,000 or `pageSize` over 100. The client never sends these (section 2). |
| `GET /imports/:id` | The import row without `fileKey`: `datasetId`, `datasetName`, `fileName`, `fileSize`, `headers`, `rowCount`, `config`, `status`, `validRows`, `invalidRows`, `processedRows`, `successCount`, `failedCount`, `checkpointRow`, `cancelRequestedAt`, `lastError`, `createdById`, `createdAt`, `validatedAt`, `queuedAt`, `startedAt`, `finishedAt` | 404 |
| `GET /imports/:id/errors?page&pageSize&errorType` | `{ items: [{ id, rowNumber, sourceColumn, fieldKey, errorType, message, phase: "VALIDATION" \| "IMPORT" }], total, breakdown: { [errorType]: count } }`. Ordered by row. `breakdown` ignores `errorType` and counts **errors**, not rows. | 404 |
| `GET /imports/:id/failed-rows.csv` | `text/csv` attachment `<name>-failed-rows.csv`: original columns plus `_row_number` and `_errors` | 409 for drafts; 429 (10 a minute, and 2 at once per user) |
| `GET /datasets/:id/templates` | `[{ id, name, config, createdAt }]` by name, first 200 | 404 |
| `POST /datasets/:id/templates` `{ name, config }` | 201 template. Partial mappings are accepted (only the config's shape is checked). | 409 `NAME_TAKEN`; 400 `VALIDATION_FAILED`; 404 |
| `GET /dashboard` | `{ totals: { total, completed, completedWithErrors, failed, inProgress, cancelled, recordsProcessed }, activity: 30 x { date: "YYYY-MM-DD" (UTC), completed, completedWithErrors, failed, cancelled, inProgress }, oldest first, recent: 5 history items }` | network |

Field meanings the UI depends on:

- `processedRows` is the progress counter for both jobs. While `VALIDATING` it counts rows checked (updated every 1,000 rows); at `VALIDATED` it equals `rowCount`; confirm resets it to 0; while importing it counts rows passed, valid or not, every 500 rows. A retry continues from where it stopped.
- `validRows` / `invalidRows` are set when validation ends and kept after confirm. `invalidRows` counts rows, not errors.
- `failedCount` grows during the import: validation-invalid rows as they are passed, plus `UNIQUE_VIOLATION` clashes found at save time (`IMPORT` phase). It counts only rows the import reached.
- `lastError` is written for users (`processor.ts:25`, `validation.job.ts:138`): show it as it is. On a `DRAFT` it means the last validation didn't finish; on `FAILED` it explains the failure; on `VALIDATED` it means Start import couldn't queue. Show it wherever it is set: the step 4 and 6 notices, the detail card.
- `checkpointRow` is the last committed row number (spreadsheet numbering, data starts at row 2); 0 means nothing committed.

### Every status: look and actions

The badge is always `ImportStatusBadge` (icon, label and tone together; never colour alone). "Wizard" means the status is only seen in `/imports/new`; history, detail and dashboard only ever receive `PENDING` and later.

| Status | Where | Badge | Progress shown | Actions available | Polling |
|---|---|---|---|---|---|
| `DRAFT` | wizard | Draft, neutral, `FilePen` | none | Steps 3 and 4 (Preview, Map and transform), Validate rows, Discard import. With `lastError`: the "validation didn't finish" Alert and Validate again. | none |
| `VALIDATING` | wizard | Validating, info, spinning `LoaderCircle` | rows checked of `rowCount` | Discard import only (the API refuses config edits and cancel while validating) | 2 s |
| `VALIDATED` | wizard | Validated, info, `ListChecks` | none | Start import (disabled when `validRows` is 0), Back to mapping, Discard import | none |
| `PENDING` | history, detail, dashboard | Queued, neutral, `Clock` | `processedRows` of `rowCount` (0 after confirm; a retry keeps the rows already passed) | Cancel import | 2 s |
| `PROCESSING` | same | Processing, info, spinning | `processedRows` of `rowCount` | Cancel import; after a cancel request, a disabled "Cancelling..." in its place | 2 s |
| `COMPLETED` | same | Completed, success, `CircleCheck` | full bar | none | stops |
| `COMPLETED_WITH_ERRORS` | same | Completed with errors, warning, `TriangleAlert` | full bar | Download failed rows | stops |
| `FAILED` | same | Failed, destructive, `CircleX` | bar at `processedRows`, frozen | Retry import (primary), Cancel import (gives up and unlocks the dataset's fields), Download failed rows when there are rows with errors | stops |
| `CANCELLED` | same | Cancelled, neutral, `Ban` | bar at `processedRows`, frozen | Download failed rows when there are rows with errors | stops |

"Rows with errors" for the download rule: `invalidRows > 0 || failedCount > 0`. The CSV contains every row with an error in either phase, so for a `FAILED` or `CANCELLED` import it also holds invalid rows the import never reached. That's why the button never states a count.

A draft id opened on the detail page (`/imports/{id}` for a `DRAFT`, `VALIDATING` or `VALIDATED` import) is replaced (`router.replace`) with `/imports/new?importId={id}`. A `PENDING`-or-later id opened in the wizard is replaced with `/imports/{id}`.

### Polling and announcements (wizard validation step and detail page)

One hook, `useImport(orgId, importId)` in `components/imports/use-import.ts`: query key `["import", orgId, importId]`, `GET /imports/:id`, `refetchInterval` returns 2000 while `POLLED.has(q.state.data?.status)`, and false after a 4xx error (a 404 included). Network and 5xx errors keep polling, so the "Retrying." copy below holds with `POLLED = { VALIDATING, PENDING, PROCESSING }`. TanStack Query already pauses the interval in a hidden tab and stops it on unmount; don't override `refetchIntervalInBackground`. Never poll the errors, history or dataset queries every 2 s.

When a polled status reaches a terminal or resting status (`VALIDATED`, `DRAFT`, `COMPLETED`, `COMPLETED_WITH_ERRORS`, `FAILED`, `CANCELLED`), invalidate `["import-errors", orgId, importId]`, `["imports", orgId]`, `["dashboard", orgId]` and `["dataset", orgId, datasetId]` (its lock and record count changed); at `COMPLETED`, `COMPLETED_WITH_ERRORS`, `FAILED` or `CANCELLED` also `["records", orgId, datasetId]` and `["datasets", orgId]`.

Poll failure: keep the last data and show, under the progress text, `text-sm text-muted-foreground` with `TriangleAlert`: "Can't reach the server. Showing the update from {time}. Retrying." (design-system section 11). A 404 while polling (the dataset was deleted, which deletes its imports) renders the not-found page on detail and section 1's "import no longer exists" state in the wizard.

**Announcements** go through one polite `role="status"` region per page (`useAnnouncer`, moved to its own module, see Components). The wizard's upload line and template "Applied" notice also speak through it; no other `role="status"` mounts pre-filled. Only changes seen during this visit are announced, never the state found on load:

| Change | Message |
|---|---|
| Progress crosses 25, 50 or 75% (each once per run; when one poll crosses several, only the highest) | "Validation {pct}% done." / "Import {pct}% done." |
| `VALIDATING` to `VALIDATED` | "Validation finished. {valid} rows are ready to import and {invalid} have errors." |
| `VALIDATING` to `DRAFT` | nothing here: the "Validation didn't finish" Alert appears with `role="alert"` |
| `PENDING` to `PROCESSING` | "Importing rows." |
| Cancel requested (`cancelRequestedAt` appears while `PROCESSING`) | "Cancelling. The import stops after the current batch." |
| to `COMPLETED` | "Import completed. {n} rows imported." |
| to `COMPLETED_WITH_ERRORS` | "Import completed with errors. {n} rows imported, {m} failed." |
| to `FAILED` | "Import failed. {lastError}" |
| to `CANCELLED` | "Import cancelled." |

So at most three progress messages per run, whatever its length. The status Alerts inside the progress card (FAILED, validation failure on a resumed draft) are there on load, so they pass `role={undefined}` (the `LockBanner` precedent); transitions are announced by the table above, not by the Alert.

### URL contract (agreed; honoured here)

| URL | Behaviour |
|---|---|
| `/orgs/{orgId}/imports/new` | Wizard at step 1. |
| `/orgs/{orgId}/imports/new?datasetId={id}` | Step 1 with the dataset selected (the Records empty state links here). The wizard keeps `?datasetId=` in sync with the select (`router.replace`, `scroll: false`) so a refresh keeps the choice. |
| `/orgs/{orgId}/imports/new?importId={id}` | Resume or discard an existing draft (the dataset lock banner links here for `VALIDATING` and `VALIDATED`). After a successful upload the wizard replaces the URL with this form, so a refresh resumes. This replaces plan task 21's `?draft=`. |
| `/orgs/{orgId}/imports/{id}` | Detail. The wizard navigates here (`router.replace`) after Start import. |
| `/orgs/{orgId}/imports?status=...&datasetId=...&from=...&to=...&page=...` | History with filters. `?datasetId=` works because the filter reads it; no screen links to it yet and none is required to. |

### Query keys and invalidation

`["datasets", orgId]`, `["dataset", orgId, datasetId]`, `["templates", orgId, datasetId]` (existing). New: `["import", orgId, id]`, `["import-errors", orgId, id, errorType ?? "all", page]`, `["imports", orgId, filters]` (filters = the cleaned URL params, page included), `["dashboard", orgId]`.

After confirm, cancel, retry or discard: write the response status into `["import", ...]` (or remove it after a discard), and invalidate `["imports", orgId]`, `["dashboard", orgId]` and `["dataset", orgId, datasetId]`. After a template save: invalidate `["templates", orgId, datasetId]`.

### Shared pieces (new, built once)

- **`errorTypes` map** in `components/imports/error-types.ts`: the design-system section 7 labels for the nine error codes. Rendered as `Badge variant="outline"`, neutral, no icon.
- **`transforms` map** in `components/import-wizard/transforms.ts` (wizard only, so not a design-system pattern):

| Type | Label | Help (one line, in the transforms dialog) |
|---|---|---|
| `TRIM` | Trim spaces | Removes spaces at the start and end. |
| `LOWERCASE` | Lowercase | Changes letters to lowercase. |
| `UPPERCASE` | Uppercase | Changes letters to uppercase. |
| `STRING_TO_NUMBER` | To number | Reads 1,234.5 as a number. Commas are thousands separators. |
| `STRING_TO_BOOLEAN` | To true/false | Reads true/false, yes/no, y/n, 1/0 and t/f, in any case. |
| `PARSE_DATE` | Parse date | Reads dates in the format you pick and stores them as YYYY-MM-DD. |

  Date format options for `PARSE_DATE`, in API order, label = format plus an example: "YYYY-MM-DD (2024-01-31)", "MM/DD/YYYY (01/31/2024)", "DD/MM/YYYY (31/01/2024)", "DD-MM-YYYY (31-01-2024)", "YYYY/MM/DD (2024/01/31)". A chain is summarised as labels joined by ", " with the format in brackets: "Trim spaces, Parse date (DD/MM/YYYY)"; an empty chain is "No transforms".
- **`ImportProgress`** in `components/imports/import-progress.tsx`: design-system section 11, built once and used by the detail page and the wizard's Validate step (`mode: "validate" | "import"`; validate mode has no actions and no counts row). Section 3 below fixes what section 11 leaves open.
- **`ErrorsSection`** in `components/imports/errors-section.tsx`: the breakdown, the error-type filter, the errors table and its pagination. Used by the wizard's Review step and the detail page (`showStage` on detail only). Section 1, step 6 specifies it.
- **`formatBytes(n)`** next to `formatCount` in `lib/field-types.ts`: base 1024, `Intl.NumberFormat(undefined, { style: "unit", unit: "kilobyte" | "megabyte", maximumFractionDigits: 1 })`; below 1 MB in kilobytes ("850 kB"), else megabytes ("2.1 MB"). The 20 MB limit is 20,971,520 bytes and shows as "20 MB".
- **`formatDuration(ms)`** in the same file: whole hours, minutes and seconds, largest two units, "1 h 5 min", "2 min 14 s", "8 s"; under a second "Under a second". (`Intl.DurationFormat` does this, but TypeScript 5.9's lib may not type it; a three-line formatter is fine.)

### Tokens used (all screens)

All from `design-system.md`. **New tokens: none.**

- Color: `background`, `foreground`, `card`, `popover`, `primary`, `primary-foreground`, `muted`, `muted-foreground`, `accent`, `destructive`, `border`, `input`, `ring`; status tones `success`, `warning`, `info`, `destructive` (badges through `ImportStatusBadge`; stat-tile icons; chart fills), `muted-foreground` as the Cancelled chart fill (section 8).
- Type: `pageTitle`, section title `text-lg font-semibold`, `CardTitle`, body `text-sm`, description `text-sm text-muted-foreground`, meta `text-xs text-muted-foreground` (chart ticks only), stat figure `text-3xl font-semibold tabular-nums` (dashboard), count `text-2xl font-semibold tabular-nums` (progress card, review summary), `font-mono text-sm` for raw CSV content only: file headers, sample cells, the Column cell of the errors table, the "Example:" value on the Map step. `tabular-nums` on every count, row number, size, percentage and date.
- Spacing: steps `1`, `2`, `3`, `4`, `6`, `8`. Page wrapper `p-4 md:p-6`, sections `gap-6`.
- Radius and shadow: installed defaults; `rounded-lg border` table frames, the drop zone and the mapping list; `rounded-xl` cards.
- Widths: wizard `mx-auto w-full max-w-5xl` (design-system section 5); history, detail and dashboard `mx-auto w-full max-w-7xl`.

### Components

Install in `apps/web`: `progress` (stock base-nova on Base UI), and `chart` (Recharts) for task 23's dashboard, loaded lazily (section 4).

Reuse as they are:
- `ImportStatusBadge`, `importStatuses` (`components/imports/import-status-badge.tsx`).
- `TableFrame`, `SkeletonRows`, `LoadError`, `formatDate`, `formatDateTime` (`components/members/parts.tsx`).
- `TablePagination` (`components/table-pagination.tsx`) with one prop change: `noun` becomes `"records" | "imports" | "errors"`. `pageCount`, `clampPage` (`lib/pagination.ts`).
- `ConfirmDialog` (`components/confirm-dialog.tsx`) for Discard import and Cancel import.
- `EmptyState` (`components/datasets/empty-state.tsx`), `FormField`, `useInvalidSubmitStatus`, `FieldSkeleton` (`components/form-field.tsx`), `Spinner`, `pageTitle`, `textLink`.
- `fieldTypes`, `formatCount`, `countOf`, `cellText` (`lib/field-types.ts`).
- `api`, `apiPath`, `errorCopy`, `isApiError`, `NETWORK_COPY` (`lib/api.ts`). `api()` sends a `FormData` body untouched, so the upload uses it too.
- `ActionBar` and `barButton` (`components/datasets/dataset-form.tsx`) for the wizard's sticky footer. One change: its status text is `hidden sm:block` in a non-wrapping row (`dataset-form.tsx:231-236`); add `flex-wrap` to the row and let a caller pass `statusId` and `statusVisible` so the step 6 help shows at 390 as a full-width first line (`basis-full sm:basis-auto`) and Start import can point `aria-describedby` at it.

Moves (no behaviour change; each keeps the imports and datasets chunks apart, the lesson of Task 19's `EmptyState` split):
- `useAnnouncer` and `useUnsavedChangesGuard` out of `components/datasets/dataset-form.tsx` into `components/use-announcer.tsx` and `components/unsaved-changes-guard.tsx`; `useAfterRender` into `components/use-after-render.ts` and `useDataset`/`datasetKey` into `components/datasets/use-dataset.ts`. `ActionBar` and `barButton` move with the guard, or into their own `components/action-bar.tsx`. Update the dataset imports.
- `SchemaTable` out of `components/datasets/schema-tab.tsx` into `components/datasets/schema-table.tsx`, exported (step 1 shows it).

New, screen-local: `components/import-wizard/*` (stepper, the six steps, `DropZone`, `MappingRow`, `TransformsDialog`, `SaveTemplateDialog`), `components/imports/*` (`ImportProgress`, `ErrorsSection`, `ImportsTable`, `ImportFilters`, `use-import.ts`, `error-types.ts`), `components/dashboard/*` (`StatTiles`, `ActivityChart`, `RecentImports`). Split files as the builder sees fit.

### Interaction states

As shell brief section 0 and datasets brief section 0. Added here:

| Element | Hover | Focus-visible | Disabled | Loading |
|---|---|---|---|---|
| Drop zone (`label` around a visually hidden file input) | `bg-muted/50` | stock ring on the zone via `has-[input:focus-visible]:ring-3 has-[input:focus-visible]:ring-ring/50` | while uploading: input stays focusable with `aria-disabled="true"` (clicks and key presses ignored, never native `disabled`), zone `opacity-60`; the "Uploading..." line explains | spinner + "Uploading {fileName}..." in place of the zone's text |
| Drop zone while a file is dragged over it | `border-ring bg-muted/50` (neutral, not a colour) | n/a | n/a | n/a |
| "Choose a CSV file" (inside the zone, styled `default`) | `bg-primary/80` | covered by the zone ring (it is the input's label) | as the zone | as the zone |
| Source column select, Template select, Error type select, Dataset select | installed | installed ring | Template select: disabled while templates load or fail, reason as help | n/a |
| Status filter (`Select multiple`) | installed | installed ring | n/a | n/a |
| Date inputs (native) | none | `border-ring` + ring | n/a | n/a |
| "Edit" (transforms) `outline` | `bg-muted` | ring | n/a | n/a |
| Transform Move up / Move down / Remove (`ghost` icon, in the dialog) | `bg-muted` | ring | Move up on the first and Move down on the last: native `disabled`, focus moved first (datasets brief move rule) | n/a |
| "Add transform" (`outline`, opens a `DropdownMenu`) | `bg-muted` | ring | at 10 transforms (API cap): `focusableWhenDisabled` + `data-disabled:opacity-50`, help "A field can have up to 10 transforms." | n/a |
| Preview rows, Save as template, Validate rows, Start import, Retry import | as their variant | ring | Start import: `focusableWhenDisabled` while `validRows` is 0, with the reason as help text | spinner + "Previewing...", "Saving...", "Starting...", "Starting...", "Retrying..." |
| Cancel import after the request (PROCESSING) | none | ring | `focusableWhenDisabled` + `data-disabled:opacity-50`, label "Cancelling...", spinner, until the status is terminal | n/a |
| Download failed rows (`<a download>` styled `outline`) | `bg-muted` | ring | n/a | none (the browser shows download progress) |
| "Show daily numbers" (`<summary>`) | `underline` | ring, `rounded-sm` | n/a | n/a |
| Step heading (`h2 tabIndex={-1}`, focused on step change) | n/a | `outline-none` (it is a programmatic focus target, not a control) | n/a | n/a |

### Performance rules (perf-budget hot paths)

- Polling: section 0 above. 2 s, only while `VALIDATING`, `PENDING` or `PROCESSING`; off when terminal, hidden or unmounted. History and dashboard refetch every 10 s only while something on screen is `PENDING` or `PROCESSING` (`refetchInterval: (q) => !q.state.error && anyActive(q.state.data) ? 10_000 : false`), never the errors table.
- Lists never render more than one page: history 20 rows, errors 50, preview tables 20 rows, recent imports 5. Selects with long option lists (up to 500 headers in each of up to 100 mapping rows, 200 datasets, 200 templates) render items only in the open popup, which the stock Base UI `Select` already does; don't pre-render options.
- Map step: one memoized `MappingRow` per field, so a change re-renders only its row (Task 19's 100-row INP lesson). `TransformsDialog` mounts only when open, with a local draft.
- Recharts (the perf budget's named exception) loads only in the dashboard's lazy plot chunk, never in a route's initial JS (section 4).
- The failed-rows download is a plain link, so the file streams to disk and never sits in JS memory.

---

## 1. `/orgs/[orgId]/imports/new` (wizard)

**Goal:** get a CSV's rows into a dataset, with the user seeing exactly which rows will fail before anything is saved. **Primary action:** one per step, always in the sticky bar or, on the Upload step, the drop zone's "Choose a CSV file": Next, Validate rows, Review results, Start import.

### Layout per breakpoint

In the shell. `mx-auto w-full max-w-5xl @container/wizard`, `gap-6`. Top to bottom: page header, stepper, the current step (`<section aria-labelledby>` with an `h2`, a one-line description and its content), the sticky action bar (`ActionBar`, `data-sticky-actions`, inside the wizard column).

Page header: `h1` "New import" (`pageTitle`) and the description "Bring rows from a CSV file into a dataset." Once a draft exists the description becomes "{fileName} into {datasetName}" (`truncate` + `title`), and an `outline` "Discard import" sits on the right (design-system page header pattern; below `sm` it wraps under the title, `h-11 w-full`).

| Width | Change |
|---|---|
| 390 | Stepper compact: "Step 4 of 6", then the step's `h2` as the large text. Mapping rows are stacked blocks. Tables scroll inside `TableFrame`. Sticky bar: Back and the primary side by side, each `flex-1 h-11` (section 15). |
| 768 | Wizard column about 464 px with the sidebar open, about 670 px collapsed: stepper still compact, mapping rows still blocks (Source column and Transforms side by side once the column is `@md/wizard`, 28 rem). |
| 1440 | Column 1,024 px: stepper horizontal (`@4xl/wizard`), mapping rows one line each with a header row (`@3xl/wizard`). Bar right aligned, installed button height. |

### Stepper

Design-system section 12, with these settled:

- `<ol aria-label="Import steps">`, items Dataset, Upload, Preview, Map and transform, Validate, Review and confirm. Items are not links (the step is decided by the draft's status, section "Step flow" below).
- Horizontal at `@4xl/wizard`: number circle `size-6 rounded-full border` + label, items joined by a `h-px w-6 bg-border` rule (`aria-hidden`). Done: `Check` icon in the circle (`aria-hidden`) and an `sr-only` " (done)" after the label. Current: `bg-primary text-primary-foreground` circle, `font-medium` label, `aria-current="step"`. Upcoming: `text-muted-foreground` (5.51:1).
- Compact below `@4xl/wizard`: the `<ol>` stays in the DOM as `sr-only` (so the step list is still there for screen readers) and a visible `<p className="text-sm text-muted-foreground tabular-nums">Step 4 of 6</p>` sits above the step's `h2`.

### Step flow and resume

The wizard derives its step from the draft. Local state only decides between steps that share a status.

| Situation | Step shown | Steps marked done |
|---|---|---|
| No `importId` | 1, or 2 after Next | earlier ones |
| `importId`, `DRAFT`, upload happened in this visit | 3 after upload, then 4 | 1 to 2 (or 3) |
| `importId`, `DRAFT`, opened fresh (resume, refresh) | 4 | 1 to 3 |
| `importId`, `VALIDATING` | 5 | 1 to 4 |
| `importId`, `VALIDATED` | 6 (Back reaches 4) | 1 to 5 |
| `importId`, `PENDING` or later | `router.replace` to `/imports/{id}` | n/a |
| `importId` 404 | "This import no longer exists" state (States table) | n/a |

While the draft loads (`?importId=` present, `useImport` pending), the header and stepper render with `Skeleton` for the step content (`aria-busy` on the section) and no bar.

**Focus between steps.** Every step change the user causes (Next, Back, upload finishing, Validate rows, Review results, Validate again, Upload a different file) moves focus to the new step's `h2` (`tabIndex={-1}`) after it renders (`useAfterRender` precedent) and scrolls the wizard column's top into view (`block: "start"`; the stock `scroll-padding` rule keeps it clear of the top bar). The heading text is the announcement. A status change the user didn't cause (validation finishing) never moves focus: it is announced and offers a button (step 5).

**Leaving.** `useUnsavedChangesGuard(dirty)` with `dirty = uploading || mappingChanged` (mapping differs from the last saved config, or from the starting one when none is saved). Descriptions: uploading "The upload of {fileName} will stop."; mapping "Your mapping for {fileName} hasn't been saved. It's saved when you validate." A draft itself is never lost by leaving: it stays on the server and the URL resumes it.

### Step 1: Dataset

**Content:** `h2` "Dataset", description "Choose the dataset these rows go into. Each row is checked against its fields." Then a stock `Select` labelled "Dataset" (`sm:w-80`, items = `GET /datasets`, placeholder "Choose a dataset"). When a dataset is chosen: a `text-sm` line "{n} fields. Required fields must have a column in the file." and the read-only `SchemaTable` for `GET /datasets/:id` (moved, see Components).

- `?importId=` wins when both are present (the draft's dataset is used). `?datasetId=` preselects when the id is in the list. When it isn't (deleted, or beyond the first 200): no selection, and under the select `text-sm text-muted-foreground` "That dataset wasn't found. Choose one from the list."
- Bar: Next. Clicking it with nothing chosen shows the field error "Choose a dataset." under the select, `aria-invalid`, focus on the select, announced through `useInvalidSubmitStatus`.
- Once a draft exists (the user came Back), the select is replaced by the dataset name as text plus `text-sm text-muted-foreground` "To use a different dataset, discard this import." The `SchemaTable` stays.

### Step 2: Upload

**Content:** `h2` "Upload", description "CSV, up to 20 MB and 100,000 rows. The first row must hold the column names." Then the drop zone.

```
1440 px (390 is the same zone at full width)
+------------------------------------------------------------------+
|                                                                  |
|                         [FileUp icon]                            |
|                  Drag and drop a CSV file here                   |
|                      [ Choose a CSV file ]                       |  default button style
|                                                                  |
+------------------------------------------------------------------+
   rounded-lg border border-dashed, py-8 px-4, text centered
```

- Markup: `<label>` (the zone) containing the icon (`aria-hidden`), the text, a `span` styled with `buttonVariants()` reading "Choose a CSV file" (`h-11 md:h-8`), and an `<input type="file" accept=".csv,text/csv" className="sr-only" aria-label="Choose a CSV file" aria-describedby="{description id} {error id}">`. Keyboard users Tab to the input (the zone shows the ring) and press Enter or Space for the native picker. Dragging is never the only way (WCAG 2.5.7).
- Drop handling: `dragover` / `dragleave` / `drop` on the zone, `preventDefault` on `dragover`; a window-level `dragover`/`drop` listener also calls `preventDefault` while step 2 is shown, so a missed drop never opens the file in the tab. While a file is over the zone: `border-ring bg-muted/50` and the text "Drop the file to upload it".
- Choosing or dropping a file **starts the upload at once** (no separate Upload button). Client checks first, in order, each shown as the zone's error (below): more than one file "Drop one file at a time."; name not ending in `.csv` (case-insensitive) "Choose a file that ends in .csv."; size 0 "This file is empty."; size over 20,971,520 bytes "This file is larger than 20 MB. Split it into smaller files and import each one." The server stays the authority.
- Request: `FormData` with `datasetId` appended **before** `file` (`upload.ts:56` rejects the other order). While it runs: zone `opacity-60`, input `aria-disabled` (focus stays on it), the zone's text becomes spinner + "Uploading {fileName}..." (also sent to `useAnnouncer`, no `role` on the line), and the guard is armed. No percentage: `fetch` has no upload progress. `ponytail:` add `XMLHttpRequest` upload progress if large uploads feel stuck.
- Success: keep the response in wizard state (the sample and `suggestedConfig` exist only in this response, section 6 gaps 1 and 2), `router.replace("?importId={id}")`, go to step 3, focus its heading.
- Errors (an `Alert variant="destructive"` under the zone, `role="alert"`, linked from the input by `aria-describedby`; the zone becomes ready for another file and focus returns to the input):

| Response | Title | Description |
|---|---|---|
| 413 `FILE_TOO_LARGE` | This file is too large | It's larger than 20 MB. Split it into smaller files and import each one. |
| 422 `TOO_MANY_ROWS` | This file has too many rows | It has more than 100,000 rows. Split it into smaller files and import each one. |
| 422 `INVALID_FILE` | This file can't be imported | `{message}.` (the API's own text, e.g. "Duplicate header "Email"", "The file is not UTF-8 text") |
| 404 | This dataset no longer exists | Go back and choose another one. (Invalidate `["datasets", orgId]`.) |
| 400, 429, network, 5xx | Couldn't upload the file | `errorCopy(err)` |

- Bar: Back (to step 1). No Next until a file is uploaded.
- With a draft (came Back from step 3 or later): the zone is replaced by a file summary, "{fileName}, {formatBytes}, {rowCount} rows, {headers.length} columns", and an `outline` "Upload a different file". It opens the Discard dialog (below) with the title "Upload a different file?"; confirming deletes the draft and shows the empty zone, focus on the step heading. Bar: Back, Next.

### Step 3: Preview

**Content:** `h2` "Preview", description "Check that the file was read correctly. These are the first rows exactly as they are in the file." A summary line, `text-sm tabular-nums`: "{fileName}: {rowCount} rows, {n} columns, {formatBytes}." Then the sample table.

- `TableFrame scrollLabel="File preview"`, `<caption className="sr-only">First {n} rows of {fileName}</caption>`. Columns: "Row" (`text-right tabular-nums`, `rowNumber` 2, 3, ...; the header is row 1, the same numbers the errors use), then one per header: header and cells `font-mono text-sm`, `whitespace-nowrap`, cells `max-w-48 truncate` + `title`. A short row (fewer cells than headers) renders empty cells with `sr-only` "Empty". A cut cell (1,000 chars) is just truncated like the rest.
- Under the table when `rowCount > sampleRows.length`: `text-sm text-muted-foreground` "Showing the first {n} of {rowCount} rows."
- Resumed draft (no sample in memory, section 6 gap 1): no table. Show the header names as a wrapped list of `font-mono text-sm` items (`<ul className="flex flex-wrap gap-2">`, each `rounded-md border px-2 py-1`) and `text-sm text-muted-foreground` "Sample rows are shown only right after the upload. The column names above are what the mapping uses."
- Bar: Back, Next.

### Step 4: Map and transform

**Content:** `h2` "Map and transform", description "Pick the column that fills each field, and how its values are cleaned up first." Then, in order: notices, the template bar, the mapping list, the unused-columns line, the preview panel.

```
1440 px (wizard column 1,024 px)
|  Map and transform                                                          |
|  Pick the column that fills each field, and how its values are cleaned up   |
|  first.                                                                     |
|  Template [None                 v]  [Save as template]                      |
|  +-----------------------------------------------------------------------+  |
|  |  Field                   Source column              Transforms          |  |
|  |  Email address           [E-mail             v]     Trim spaces,        |  |
|  |  Email, required, unique Example: ana@example.com   Lowercase    [Edit] |  |
|  |  Full name               [Full Name          v]     Trim spaces  [Edit] |  |
|  |  Text, required          Example: Ana Ruiz                              |  |
|  |  Signed up               [signup_date        v]     Trim spaces, Parse  |  |
|  |  Date                    Example: 31/01/2024        date (DD/MM/YYYY)   |  |
|  |                                                                  [Edit] |  |
|  |  Plan tier               [Not mapped         v]     Trim spaces  [Edit] |  |
|  |  Text                                                                   |  |
|  +-----------------------------------------------------------------------+  |
|  Columns not used: Notes, Internal ID                                       |
|                                                                             |
|  Preview                                                  [Preview rows]    |
|  Your mapping on the first 20 rows. Duplicates and values already in the    |
|  dataset are checked during validation, not here.                           |
|  +-----------------------------------------------------------------------+  |
|  | Row  Email address            Full name   Signed up     Plan tier      |  |
|  |   2  ana@example.com          Ana Ruiz    31 Jan 2024                  |  |
|  |   3  (!) "bob@" is not a      Bob Li      2 Feb 2024                   |  |
|  |      valid email address                                               |  |
|  +-----------------------------------------------------------------------+  |
|  2 of 20 rows have problems.                                                |
|  ---------------------------------------------------------------------------|
|                                                 [Back] [Validate rows]      |  sticky

390 px
| Step 4 of 6                        |
| Map and transform                  |
| Pick the column that fills each    |
| field, and how its values are ...  |
| Template                           |
| [None                          v]  |
| [Save as template]                 |
| +--------------------------------+ |
| | Email address                  | |
| | Email, required, unique        | |
| | Source column                  | |
| | [E-mail                     v] | |
| | Example: ana@example.com       | |
| | Transforms                     | |
| | Trim spaces, Lowercase         | |
| | [Edit]                         | |
| +--------------------------------+ |
| (one block per field, gap-3)       |
| [   Back   ] [  Validate rows  ]   |  sticky
```

**Starting mapping.** From the saved `config` when the draft has one; else the upload's `suggestedConfig`; else (resumed draft never validated, section 6 gap 2) every field unmapped with the type's default chain (Text and Email: Trim spaces; Number: Trim spaces, To number; True/false: Trim spaces, To true/false; Date: Trim spaces, Parse date (YYYY-MM-DD), mirroring `apps/api/src/pipeline/transforms.ts:61`). One mapping per dataset field, in field order; keep react-hook-form + zod (stack convention) with `useFieldArray` keyed on `fieldKey`.

**Notices** (stacked, above the template bar, each a default `Alert` with `role={undefined}` because they are there on arrival):
- Draft is `VALIDATED`: "These rows are already validated" / "Changing the mapping means validating again, which replaces the current results."
- Draft is `DRAFT` with `lastError`: `Alert variant="destructive"`, "The last validation didn't finish" / "{lastError}".

**Template bar** (`flex flex-wrap items-end gap-2`): stock `Select` labelled "Template" (`sm:w-64`, items from `GET /datasets/:id/templates`, first option "None", placeholder "None") and `outline` "Save as template".
- Applying a template (choosing one): for each dataset field, if the template has a mapping for its key, take the template's `sourceColumn` and `transforms`; a `sourceColumn` not in this file's headers becomes unmapped. Template entries for keys the dataset no longer has are ignored. Fields the template doesn't mention keep their current mapping. Then a default `Alert` (`role={undefined}`; the same text goes to `useAnnouncer`) above the list: "Applied {name}." plus, when columns were dropped, "These columns from the template aren't in this file, so their fields are unmapped: {Field label} ({column}), ..." It goes away on the next apply or on Validate rows. The select returns to showing the applied template's name.
- Templates loading: select disabled, placeholder "Loading templates...". Load error: select disabled, help "Couldn't load templates." (the step still works).
- "Save as template" opens a `Dialog`: title "Save as template", description "Saves the column for each field and its transforms, so the next import into {datasetName} can reuse them." One `FormField` "Name" (`maxLength={100}`, trimmed, required: "Enter a name."). Buttons "Cancel" and `default` "Save template" (busy "Saving..."). Saves the current mapping as it is, complete or not. 409 `NAME_TAKEN`: field error "A template with this name already exists for {datasetName}." (focused, announced). Network and other errors: `Alert variant="destructive"` in the dialog, `errorCopy`. Success: close, `toast.success("Template saved")`, invalidate templates, focus returns to "Save as template".

**Mapping list.** `<ul aria-label="Field mappings">`, one `<li>` per field, each wrapping `<div role="group" aria-labelledby="{field label id}">`:

1. **Field:** label `text-sm font-medium` (`truncate` + `title`, the group's name), then `text-sm text-muted-foreground` "{Type label}" plus ", required" and ", unique" when they apply ("Email, required, unique").
2. **Source column:** stock `Select` labelled "Source column" (label visible below `@3xl/wizard`, `sr-only` above). First item "Not mapped", then every header in file order, `font-mono` items. Under it, when a sample exists and the column has a non-empty value in the sample: `text-sm text-muted-foreground` "Example: " + the first non-empty sample value in `font-mono`, `truncate` + `title`. Required and unmapped on submit: field error "Choose a column for this required field." (`aria-invalid`, `aria-describedby`).
3. **Transforms:** the chain summary (`text-sm`, `id` for `aria-describedby`) and an `outline` "Edit" (`h-11 md:h-8`, `aria-label="Edit transforms for {field label}"`, `aria-describedby` = the summary). Shown for unmapped fields too (the chain applies once a column is picked).

Layout: below `@3xl/wizard` each `<li>` is a block `rounded-lg border p-3 flex flex-col gap-3`, list `gap-3`; Source column and Transforms side by side from `@md/wizard`. At `@3xl/wizard` the list is one `rounded-lg border divide-y`, rows `grid grid-cols-[minmax(0,14rem)_minmax(0,16rem)_minmax(0,1fr)] gap-3 px-3 py-2 items-start`, with an `aria-hidden` header row "Field", "Source column", "Transforms" (`text-sm font-medium text-muted-foreground`).

**Columns not used:** headers no field maps to, as `text-sm text-muted-foreground` "Columns not used: {a}, {b}." with the names in `font-mono`; omitted when every column is used. They are ignored on import (spec section 9).

**Transforms dialog** (`TransformsDialog`, stock `Dialog`, `sm:max-w-lg`):

```
+----------------------------------------------------------+
| Transforms for Signed up                                 |
| Applied in order to the signup_date value before it's    |
| checked as a Date.                                       |
|                                                          |
| 1  Parse date                          [^] [v] [x]       |
|    Reads dates in the format you pick and stores them    |
|    as YYYY-MM-DD.                                        |
|    Date format in the file                               |
|    [DD/MM/YYYY (31/01/2024)           v]                 |
| 2  Trim spaces                         [^] [v] [x]       |
|    Removes spaces at the start and end.                  |
|                                                          |
| [+ Add transform v]                                      |
| Without Parse date, values must already look like        |
| 2024-01-31.                                              |
|                                       [Cancel] [Apply]   |
+----------------------------------------------------------+
```

- Title "Transforms for {field label}". Description "Applied in order to the {column} value before it's checked as {Type label}." (`{column}` in `font-mono`; unmapped: "Applied in order to the column's value, once one is picked, before it's checked as {Type label}.")
- The chain is an `<ol aria-label="Transforms">`; each `<li>`: the step number (a real sequence), the label (`font-medium`), the help line (`text-sm text-muted-foreground`), and for Parse date a stock `Select` labelled "Date format in the file" with the five options. Actions: `ghost` icon buttons Move up (`ArrowUp`), Move down (`ArrowDown`), Remove (`X`), `size-11 md:size-8`, names "Move {label} up", "Move {label} down", "Remove {label}". After a move or remove, focus follows the datasets brief's field-editor rule, and the dialog's own `role="status"` says "{label} moved to position {n} of {total}." or "{label} removed."
- "Add transform": `outline` with `Plus`, opening a `DropdownMenu` of the six transforms (label + help as the item's description). Adding appends; Parse date starts at YYYY-MM-DD. Focus goes to the new item's format select (Parse date) or its Remove button, never to a move button that can be natively disabled. Disabled at 10 (help in the interaction states table). The same transform may appear twice; the API allows it.
- Type hint under the list, `text-sm text-muted-foreground`, only when the chain lacks the type's converter: Number without To number: "Without To number, values must already be plain numbers like -12.5, with no thousands separators."; True/false without To true/false: "Without To true/false, values must be exactly true or false."; Date without Parse date: "Without Parse date, values must already look like 2024-01-31."
- Empty chain: the list is replaced by `text-sm text-muted-foreground` "No transforms. The value is checked as it is in the file."
- Footer: "Cancel" (discards the dialog's draft) and `default` "Apply" (writes the chain into the row). Esc = Cancel. Focus returns to the row's "Edit".

**Preview panel** (`h3` "Preview", `text-base font-semibold`; description as in the wireframe; `outline` "Preview rows" on the right):
- Runs `POST /preview` with the current mapping once when the step opens, then only on "Preview rows" (the API allows 30 a minute per user, so no preview on every change). After any mapping change: `text-sm text-muted-foreground` "Your changes aren't in this preview yet." next to the button.
- Table: `TableFrame scrollLabel="Mapping preview"`, caption "First {n} rows after mapping and transforms". Columns "Row" (right, `tabular-nums`), then one per field (header = field label, `whitespace-nowrap`). A cell renders `cellText(field.type, value)` (same formatting as the records table; `null` shows `sr-only` "Empty"). A cell with an error for that field: `text-destructive`, `TriangleAlert` (`aria-hidden`, `size-3.5`), `sr-only` "Error: " and the error's `message` (`min-w-48`, wraps). A row error with `fieldKey: null` (`MALFORMED_ROW`) renders one cell spanning the field columns: "Malformed row: {message}." in the same destructive style. Previous results stay dimmed (`opacity-60`, `aria-busy`) while a new preview runs.
- Under the table: "{n} of {total} rows have problems." or "No problems in these {total} rows." (`text-sm`, `tabular-nums`). No announcement beyond the button's own busy state; the line is in a `role="status"` so the result is read.
- Errors: 429 "You've run many previews in a short time. Wait a minute and try again."; 409 `INVALID_STATE`: refetch the draft and follow the step flow; 422 `INVALID_FILE`: "{message}."; network: `NETWORK_COPY`. Each as `Alert variant="destructive"` in the panel.

**Bar:** Back (to 3), then the primary:
- "Validate rows", busy "Starting...". Client check first (every required field mapped). Invalid: focus the first invalid Source column select, announce its message (`useInvalidSubmitStatus` with a custom `onInvalid` reading `errors.mappings[i].sourceColumn`, the datasets nested-error precedent). Then `PUT /config`, then `POST /validate`, then step 5 with focus on its heading.
- "Next" instead, when the draft is `VALIDATED` and the mapping equals the saved config: goes to step 6 with no request.
- Errors of Validate rows (`Alert variant="destructive"` at the end of the step, above the bar, scrolled into view, `role="alert"`):

| Response | Copy |
|---|---|
| 400 `INVALID_CONFIG` | Title "The mapping has problems", then the `details` strings as a list. (Shown raw: they name the field and column, and the client checks make them rare. A dataset field changed since the step opened is the usual cause, so also refetch `["dataset", ...]`.) |
| 409 `INVALID_STATE` | "This import changed in another tab or window. It now shows its current step." Refetch the draft and follow the step flow. |
| 503 `QUEUE_UNAVAILABLE` | "Validation couldn't start. Try again." (The mapping was saved; Validate rows retries.) |
| 404 | The "import no longer exists" state. |
| network, 5xx | `NETWORK_COPY` |

### Step 5: Validate

**Content:** `h2` "Validate", description "Every row is checked against the fields of {datasetName}, and unique values against the rest of the file and the records already there." Then `ImportProgress mode="validate"`.

```
1440 px, VALIDATING
+-------------------------------------------------------------------+
| [o Validating]                                                    |
| [==================>                                       ]      |
| 12,000 of 40,000 rows checked (30%)                               |
| Validation runs in the background, so you can leave this page     |
| and come back to it.                                              |
+-------------------------------------------------------------------+
(no sticky bar while validating; "Discard import" stays in the header)

VALIDATED (found during this visit)
+-------------------------------------------------------------------+
| [= Validated]                                                     |
| [==========================================================]      |
| 40,000 of 40,000 rows checked (100%)                              |
| Validation finished: 39,880 rows are ready to import and 120      |
| have errors.                                                      |
+-------------------------------------------------------------------+
                                       [Back] [Review results]       sticky
```

- Progress: `Progress` value `processedRows / rowCount * 100`, `aria-label="Validation progress"`, `getAriaValueText` (the Base UI name; section 11's `getValueLabel` is Radix) returning the text line. Line: "{processedRows} of {rowCount} rows checked ({pct}%)", `pct` rounded down.
- `VALIDATING`: no bar buttons. Leaving is safe (the draft and the URL survive).
- `VALIDATED` seen during this visit: the summary line above, announced (section 0), and the bar Back, `default` "Review results" (goes to 6, focus its heading). Focus is not moved by the status change.
- `DRAFT` with `lastError` seen during this visit (validation failed): `Alert variant="destructive"` in the card, `role="alert"`: "Validation didn't finish" / "{lastError}". Bar: Back (to 4) and `default` "Validate again" (re-sends `POST /validate` with the saved config; same error table as step 4).
- Resume lands here only for `VALIDATING`; a `VALIDATED` resume goes straight to 6.

### Step 6: Review and confirm

**Content:** `h2` "Review and confirm", description "Rows with errors are skipped. The rest are imported in the background." Then the summary card, the `ErrorsSection`, the bar.

```
1440 px
|  +--------------------------------------------------------------------+ |
|  | Rows in file        Ready to import      With errors                | |
|  | 40,000              39,880               120                        | |
|  | 120 rows with errors will be skipped. After the import you can       | |
|  | download them with their errors, fix them and import them again.     | |
|  | Unique values are checked again while importing, so a few more rows  | |
|  | can fail if someone imports the same values first.                   | |
|  +--------------------------------------------------------------------+ |
|  Errors by type                                                         |
|  A row can have more than one error, so these can add up to more than   |
|  the rows with errors.                                                  |
|  +----------------------------------+                                   |
|  | [Invalid email]               84 |                                   |
|  | [Required value missing]      31 |                                   |
|  | [Duplicate in file]           12 |                                   |
|  +----------------------------------+                                   |
|  Error type [All error types (127)  v]                                  |
|  +--------------------------------------------------------------------+ |
|  | Row  Column     Field          Error             Message            | |
|  |   3  E-mail     Email address  [Invalid email]   "bob@" is not a    | |
|  |                                                  valid email address| |
|  |  14  Full Name  Full name      [Required value   Full name is       | |
|  |                                 missing]         required           | |
|  +--------------------------------------------------------------------+ |
|  127 errors, page 1 of 3                         [< Previous][Next >]   |
|  -----------------------------------------------------------------------|
|                                              [Back] [Start import]      |  sticky
```

390: the three figures become `grid-cols-3` with `text-2xl` figures (they fit at 358 px: "40,000" is about 80 px), labels wrap; the breakdown list is full width; the table scrolls in its frame; pagination icon-only.

**Summary card:** `Card`, `<dl className="grid grid-cols-3 gap-4">` with label `text-sm text-muted-foreground` and value `text-2xl font-semibold tabular-nums`: "Rows in file" (`rowCount`), "Ready to import" (`validRows`), "With errors" (`invalidRows`). Then the sentences (`text-sm`):
- `invalidRows > 0`: "{invalidRows} rows with errors will be skipped. After the import you can download them with their errors, fix them and import them again."
- `invalidRows === 0`: "Every row passed validation."
- Always (the dataset has a unique field): "Unique values are checked again while importing, so a few more rows can fail if someone imports the same values first." Omit when no field is unique.

**`ErrorsSection`** (shared with detail):
- **Breakdown** (`h3` "Errors by type" + the description line in the wireframe): `<ul>` in a `rounded-lg border divide-y sm:max-w-md`, one `<li>` per `breakdown` entry sorted by count descending (ties in section 7 order): the `errorTypes` badge left, the count right (`tabular-nums`). Hidden when `breakdown` is empty.
- **Filter:** stock `Select` labelled "Error type", `sm:w-72`: "All error types ({total})", then each type in the breakdown with its count, "Invalid email (84)". Changing it resets to page 1. Hidden when there is at most one type.
- **Table:** `TableFrame scrollLabel="Row errors table"` (no focusable cells), `<caption className="sr-only">Row errors, page {n} of {pages}</caption>`.

| Column | Content | Width / alignment |
|---|---|---|
| Row | `rowNumber` | `text-right tabular-nums whitespace-nowrap` |
| Column | `sourceColumn` in `font-mono`, `truncate` + `title`, `max-w-48`; `null` with `fieldKey` set: `text-muted-foreground` "Not mapped"; both `null` (`MALFORMED_ROW`): `text-muted-foreground` "Whole row" | `min-w-32` |
| Field | the field's label from the dataset (fallback: `fieldKey`); empty with `sr-only` "Empty" when `null` | `min-w-32 max-w-48 truncate` + `title` |
| Error | `errorTypes` badge | `whitespace-nowrap` |
| Message | `message` (the reason; the API quotes the bad value and caps it at 100 characters) | `min-w-64 max-w-md`, wraps |
| Stage (detail only, `showStage`) | `phase`: "Validation" or "Import" | `whitespace-nowrap` |

- Pagination: `TablePagination noun="errors"`, page size 50, `pages = pageCount(total, 50, 10_000)`; local state (not the URL); `placeholderData: keepPreviousData`, previous rows dimmed; after a page change focus the frame (records-table precedent). When `total > 500,000`: `text-sm text-muted-foreground` "Showing the first 500,000 errors. Download the failed rows for the rest." (detail only; the download isn't available before confirm).
- States: loading = real header + `SkeletonRows rows={5} columns={5 or 6}`, breakdown as three `Skeleton h-5` lines; error = `LoadError title="Couldn't load the row errors"`; empty (no errors) = `EmptyState` icon `CircleCheck` "No row errors" / "Every row passed validation." (design-system section 13), and the breakdown, filter and pagination are not rendered.

**Bar:** Back (to 4, where the "already validated" notice shows) and `default` "Start import" (busy "Starting...").
- `validRows === 0`: Start import is disabled (`focusableWhenDisabled`) with help text in the bar (the `ActionBar` status slot, linked by `aria-describedby` on Start import): "No valid rows to import. Fix the file and upload it again." (design-system section 13); at 390 it wraps to a full-width line above the two buttons.
- Success: `toast.success("Import started")`, invalidate as section 0, `router.replace("/orgs/{orgId}/imports/{id}")` (Back then returns to the page before the wizard, not to a spent draft).
- Errors (`Alert variant="destructive"` above the bar, `role="alert"`): 409 `NOTHING_TO_IMPORT` the disabled-reason copy; 409 `INVALID_STATE` "This import was already started or discarded in another tab or window." then refetch and follow the step flow (an import that started goes to its detail page); 503 `QUEUE_UNAVAILABLE` "The import couldn't start. Try again."; network `NETWORK_COPY`.

### Discard import

`outline` "Discard import" in the page header whenever a draft exists (steps 2 to 6, also while validating). `ConfirmDialog variant="destructive"`:
- Title "Discard this import?"; from step 2's "Upload a different file": "Upload a different file?".
- Description "This deletes {fileName} and its mapping. Nothing has been imported from it." Buttons "Keep import" and "Discard import" (busy "Discarding...").
- Success: remove `["import", ...]`, invalidate `["dataset", orgId, datasetId]` (a `VALIDATING`/`VALIDATED` draft released its lock), `toast.success("Import discarded")`, then `router.replace("/orgs/{orgId}/imports/new?datasetId={datasetId}")` and step 1 (header button) or step 2 (Upload a different file), focus on that step's heading. 404 counts as success.
- 409 `INVALID_STATE` (confirmed elsewhere): dialog error "This import has already started, so it can't be discarded.", `confirmDisabled`; closing the dialog replaces the URL with the detail page.

### States

| State | Treatment |
|---|---|
| Loading datasets (step 1) | `FieldSkeleton label="Dataset"` at select height. |
| Datasets error | `LoadError title="Couldn't load datasets"` in place of the select. No bar. |
| No datasets | `EmptyState` icon `Database`: Owner, Admin "No datasets yet" / "Create a dataset first. Its fields decide what each imported row must contain." / `default` link "Create dataset" (to `/datasets/new`); Member "No datasets yet" / "Ask an owner or admin to create one." / no action. No bar. |
| Loading the chosen dataset's fields | `SchemaTable` shows its own skeleton (it already does). |
| Dataset fields error (`GET /datasets/:id`, step 1 or a resumed draft) | `LoadError title="Couldn't load the dataset's fields"` in place of the `SchemaTable` (step 1) or the step content (resume, which needs the fields for steps 4 and 6). Next stays, but step 4 can't open until it loads. 404: step 1 shows "That dataset wasn't found. Choose one from the list."; a resumed draft shows the "import no longer exists" state. |
| Loading a resumed draft | Header and stepper, step content `Skeleton` blocks, `aria-busy`. No bar. |
| Draft load error | `LoadError title="Couldn't load this import"`, no bar. |
| Import no longer exists (404 on the draft) | `EmptyState` icon `FileX`: "This import no longer exists" / "It was discarded, or its dataset was deleted." / `default` link "Start a new import" (to `/imports/new`). |
| Uploading | Step 2 rules. |
| Validating | Step 5 rules. |
| Each step's errors | In the step sections above. |
| Empty template list | The Template select shows only "None", no extra copy. |

### Content

| Item | Copy |
|---|---|
| `h1` / description | New import / Bring rows from a CSV file into a dataset. (With a draft: {fileName} into {datasetName}) |
| Steps | Dataset; Upload; Preview; Map and transform; Validate; Review and confirm |
| Compact stepper | Step {n} of 6 |
| Buttons | Next; Back; Choose a CSV file; Upload a different file; Save as template; Save template; Preview rows; Edit; Add transform; Apply; Cancel; Validate rows; Review results; Validate again; Start import; Discard import; Keep import |
| Busy labels | Uploading {fileName}...; Saving...; Previewing...; Starting...; Discarding... |
| Toasts | Template saved; Import started; Import discarded |
| `<title>` | New import - {orgName} - DataBridge |

### Accessibility

- Focus order: shell, "Discard import" (when shown), step content (its controls in DOM order), the bar (Back, then the primary). The stepper has no focusable items.
- One `h1`; each step an `h2` focused on change; panels inside steps use `h3`.
- Drop zone: a real file input with a visible label; keyboard and screen reader users never need drag; the zone's error is linked by `aria-describedby` and announced as an alert.
- Every select has a visible label (Source column's goes `sr-only` only where the column header shows it, the datasets precedent). Icon-only buttons in the dialog are named per transform.
- Errors in cells are text plus icon, never colour alone. Required-mapping errors are field errors.
- Touch: bar buttons `h-11`, Edit `h-11`, dialog icon buttons `size-11` below `md`; the "Choose a CSV file" target is the whole zone.
- Motion: the spinners only (badge, buttons), frozen by the global reduced-motion rule; the step change has no transition.

---

## 2. `/orgs/[orgId]/imports` (history)

**Goal:** find an import and open it. **Primary action:** "New import".

### Layout per breakpoint

In the shell. `mx-auto w-full max-w-7xl min-w-0`, `gap-6`. Header (`h1` "Imports", description "Every import started in this organization.", `default` link "New import" to `/imports/new`), the filter row, the table, pagination. Design-system sections 9 and 10 already draw it; this is the same with the multi-select status filter.

| Width | Change |
|---|---|
| 390 | "New import" wraps under the description, `h-11 w-full`. Filters `grid grid-cols-2 gap-2`: Status, Dataset; From, To; "Clear filters" on its own row. Table scrolls in its frame, rows `py-3`. Pagination icon-only. |
| 768 | Filters `flex flex-wrap items-end gap-2`, each `sm:w-44`. Table scrolls. |
| 1440 | Filters on one line. Table fits. |

### Wireframes

```
1440 px
|  Imports                                                          [New import] |
|  Every import started in this organization.                                    |
|  Status          Dataset          From           To                            |
|  [2 statuses v]  [All datasets v] [2026-12-01]   [__________]   [Clear filters] |
|  Dates are UTC days.                                                           |
|  +--------------------------------------------------------------------------+  |
|  | File               Dataset    Status                  Rows  Imported Failed  Created by  Created            Finished        |
|  | customers-dec.csv  Customers  [! Completed with err] 40,000  39,850    150   Ana Ruiz    8 Dec 2026, 14:05  8 Dec 2026, 14:06 |
|  | products-q4.csv    Products   [o Processing]          1,200     500      0   Bob Li      9 Dec 2026, 09:12                   |
|  +--------------------------------------------------------------------------+  |
|  132 imports, page 2 of 7                                 [< Previous][Next >] |

390 px
| Imports                            |
| Every import started in this ...   |
| [          New import            ] |
| Status          Dataset            |
| [All statu v]   [All datas v]      |
| From            To                 |
| [__________]    [__________]       |
| Dates are UTC days.                |
| +--------------------------------> |
| | File          Dataset   Stat ... |
| +--------------------------------> |
| Page 2 of 7            [<] [>]     |
```

### Hierarchy

1. `h1` and "New import".
2. File names (`font-medium` links) and status badges.
3. Counts and dates in `tabular-nums`, the rest regular weight.

### Filters

All in the URL (`router.replace`, `scroll: false`); any change resets `page`. `["imports", orgId, filters]` reads the cleaned params.

- **Status:** stock `Select multiple`, label "Status", items the six history statuses in section 7 order, each with its badge icon (`aria-hidden`) and label. Trigger text: none chosen "All statuses"; one chosen its label; several "{n} statuses". URL: repeated `status=`.
- **Dataset:** stock `Select`, label "Dataset", first item "All datasets", then `GET /datasets` (first 200). While datasets load or if they fail, the select is disabled with help "Couldn't load datasets." on failure; the table still loads.
- **From / To:** native `<input type="date">`, labels "From" and "To"; `max` on From = To's value and `min` on To = From's value, so the browser blocks a reversed range. One help line under the row, `text-sm text-muted-foreground`, "Dates are UTC days." linked to both inputs by `aria-describedby` (the API filters on UTC day bounds, `imports.service.ts:323`).
- **Clear filters:** `ghost`, only when a filter is set; clears all four and focuses the Status trigger.
- **URL cleaning** before the request (a hand-edited or stale URL must never reach the API's 400): drop status values outside the six; drop `datasetId` unless it is a UUID; drop a date that isn't `YYYY-MM-DD`; if `from > to` drop `to`; clamp `page` with `clampPage` once `total` is known (`pageCount(total, 20, 10_000)`). Write the cleaned URL back with `router.replace` when it changed.

### Table

`ImportsTable` in `TableFrame` (rows have links, so no `scrollLabel`). `<caption className="sr-only">Imports in {orgName}, page {n} of {pages}</caption>`.

| Column | Content | Width / alignment |
|---|---|---|
| File | `Link` to `/imports/{id}`, `block truncate font-medium` + `title` | `min-w-32 max-w-64` |
| Dataset | `datasetName`, `truncate` + `title` (text, not a link: one link per row) | `min-w-24 max-w-48` |
| Status | `ImportStatusBadge` | `whitespace-nowrap` |
| Rows | `rowCount` | `text-right tabular-nums` |
| Imported | `successCount` | `text-right tabular-nums` |
| Failed | `failedCount` | `text-right tabular-nums` |
| Created by | `createdBy.name`, `truncate` + `title` | `min-w-24 max-w-48` |
| Created | `formatDateTime(createdAt)` | `whitespace-nowrap tabular-nums` |
| Finished | `formatDateTime(finishedAt)`; `null`: empty with `sr-only` "Not finished" | `whitespace-nowrap tabular-nums` |

At 1440 the table fits with typical names; long names may scroll inside the table frame.

Rows `*:py-3 md:*:py-2`. `placeholderData: keepPreviousData`: refetches keep rows at `opacity-60` with `aria-busy`. The 10 s refresh while a visible row is `PENDING` or `PROCESSING` (section 0) updates badges and counts in place, without moving focus or announcing.

Pagination: `TablePagination noun="imports"`, page size 20.

### States

| State | Treatment |
|---|---|
| Loading | Header, filters (Dataset select disabled until datasets load), `TableFrame busy` with the real header and `SkeletonRows rows={5} columns={9}`. Pagination hidden. |
| Error | `LoadError title="Couldn't load imports"` in place of the table. Header and filters stay. |
| Empty, no filters | `EmptyState` icon `FileUp`: "No imports yet" / "Upload a CSV to bring rows into a dataset." / `outline` link "New import" (the header keeps the one primary). Filters hidden. |
| Empty, filtered | `EmptyState` icon `SearchX`: "No imports match these filters" / "Try a different status, dataset or date range." / `outline` "Clear filters". Filters stay. |
| Refetch | Rows dimmed, `aria-busy`. |

### Content

| Item | Copy |
|---|---|
| Title / description | Imports / Every import started in this organization. |
| Button | New import |
| Filter labels and empty values | Status: All statuses, {n} statuses; Dataset: All datasets; From; To; Clear filters; Dates are UTC days. |
| Columns | File, Dataset, Status, Rows, Imported, Failed, Created by, Created, Finished |
| `<title>` | Imports - {orgName} - DataBridge |

### Accessibility

Focus order: shell, "New import", Status, Dataset, From, To, Clear filters, one link per row, pagination. The status trigger's accessible name is its label plus the trigger text ("Status, 2 statuses"). Filter changes don't announce; the table's `aria-busy` and the caption (with the page) carry it.

---

## 3. `/orgs/[orgId]/imports/[importId]` (detail)

**Goal:** follow one import to the end and act on its outcome. **Primary action:** "Retry import" when `FAILED`; otherwise the page has only secondary actions (Cancel import, Download failed rows), which is correct for a status page.

### Layout per breakpoint

In the shell. `mx-auto w-full max-w-7xl min-w-0`, `gap-6`. `Breadcrumb` ("Imports" link / {fileName}, truncated), `h1` {fileName} (`wrap-anywhere`), meta line, then a grid `lg:grid-cols-[minmax(0,1fr)_20rem] gap-6`: the progress card left, the timings card right. Then the "Row errors" section full width.

Meta line, `text-sm text-muted-foreground tabular-nums`: "Into " + `textLink` to `/datasets/{datasetId}` with `datasetName` + ". {rowCount} rows, {formatBytes(fileSize)}."

| Width | Change |
|---|---|
| 390 | Single column: progress card, timings card, errors. Card header row wraps: badge on its own line, actions below as full-width `h-11` buttons (Retry first). Counts `grid-cols-3` with `text-2xl`. Errors table scrolls in its frame. |
| 768 | Single column (the two-column grid starts at `lg`). Actions on the badge's line, right aligned, wrapping if needed. |
| 1440 | Progress card and timings side by side; errors below at full width. |

### Wireframes

```
1440 px, PROCESSING
|  Imports / customers-dec.csv                                                 |
|  customers-dec.csv                                                           |
|  Into Customers. 40,000 rows, 2.1 MB.                                        |
|  +-----------------------------------------------------+ +-----------------+ |
|  | [o Processing]                     [Cancel import]  | | Timings         | |
|  | [=================>                              ]  | | Created         | |
|  | 12,500 of 40,000 rows processed (31%)               | | 8 Dec, 14:01    | |
|  | Processed      Imported       Failed                | | Validated       | |
|  | 12,500         12,380         120                   | | 8 Dec, 14:02    | |
|  | Importing in batches. You can leave this page; it   | | Queued          | |
|  | keeps running.                                      | | 8 Dec, 14:03    | |
|  +-----------------------------------------------------+ | Started         | |
|                                                          | 8 Dec, 14:03    | |
|                                                          | Finished        | |
|                                                          | Not yet         | |
|                                                          | Duration        | |
|                                                          | Still running   | |
|                                                          +-----------------+ |
|  Row errors                                                                  |
|  (ErrorsSection with the Stage column)                                       |

1440 px, FAILED (card only)
+-----------------------------------------------------------------------+
| [x Failed]          [Download failed rows] [Cancel import] [Retry import] |
| [===================>                                          ]      |
| 15,000 of 40,000 rows processed (37%)                                 |
| Processed      Imported       Failed                                  |
| 15,000         14,860         140                                     |
| +-------------------------------------------------------------------+ |
| | (x) Import failed                                                 | |
| |     The import stopped before finishing. Retry it to continue     | |
| |     from where it stopped.                                        | |
| |     Rows already imported are kept. Retrying continues from       | |
| |     row 15,002.                                                   | |
| +-------------------------------------------------------------------+ |
+-----------------------------------------------------------------------+

390 px, COMPLETED_WITH_ERRORS
| Imports / customers-dec.csv        |
| customers-dec.csv                  |
| Into Customers. 40,000 rows,       |
| 2.1 MB.                            |
| +--------------------------------+ |
| | [! Completed with errors]      | |
| | [   Download failed rows     ] | |
| | [============================] | |
| | 40,000 of 40,000 rows          | |
| | processed (100%)               | |
| | Processed  Imported  Failed    | |
| | 40,000     39,850    150       | |
| | 150 rows could not be imported.| |
| | Download them, fix the values  | |
| | and import them again.         | |
| +--------------------------------+ |
| (timings card, then Row errors)    |
```

### Hierarchy

1. `h1` file name, then the status badge (the only colour on the page besides error badges).
2. The progress bar and the three counts.
3. Actions (Retry as the one `default` button when present).
4. Row errors.

### Progress card (`ImportProgress mode="import"`)

Design-system section 11, with these settled:

- Header row: `ImportStatusBadge` left; actions right in this DOM order: Retry import, Cancel import, Download failed rows (primary first in both DOM and view; at 390 they stack full width in that order, above `sm` they sit on one line in that order). No `order-*` utilities. Actions per status: section 0 matrix.
- `Progress` (installed `progress`), value `processedRows / rowCount * 100`, `aria-label="Import progress"`, `getAriaValueText` returning the text line. The line: "{processedRows} of {rowCount} rows processed ({pct}%)", `pct` rounded down, so 100% only when done. `PENDING` shows the real `processedRows`: 0% after confirm, the rows already passed after a retry (`imports.service.ts:284` keeps them).
- Counts `<dl>`: Processed (`processedRows`), Imported (`successCount`), Failed (`failedCount`).
- Status line, per status (section 11 copy, with three fixes):
  - `PENDING`: "Waiting in the queue."
  - `PROCESSING`: "Importing in batches. You can leave this page; it keeps running." With `cancelRequestedAt` set: "Stopping after the current batch. Rows already imported stay in the dataset."
  - `COMPLETED`: "All {successCount} valid rows were imported."
  - `COMPLETED_WITH_ERRORS`: "{failedCount} rows could not be imported. Download them, fix the values and import them again."
  - `FAILED`: `Alert variant="destructive"` with `role={undefined}` (it's there on load; the transition is announced by section 0), title "Import failed", description `lastError`, then "Rows already imported are kept." plus "Retrying continues from row {checkpointRow + 1}." when `checkpointRow > 0`, or "Retrying starts from the first row." when it is 0 (section 11's `{checkpointRow + 1}` would say "row 1", which is the header).
  - `CANCELLED`: "Import cancelled. {successCount} rows imported before it stopped are kept." When `successCount` is 0: "Import cancelled before any rows were imported."
  - A bar can sit still for a while during `PROCESSING`: the worker retries a failing batch with backoff (5 s, then 10 s) and the status stays `PROCESSING`. No extra copy; the poll-failure note covers a dead connection.

**Cancel import** (`outline`): `ConfirmDialog variant="destructive"`.

| Status | Title | Description | Buttons |
|---|---|---|---|
| `PENDING`, `PROCESSING` | Cancel this import? | Rows already imported stay in the dataset. Processing stops at the end of the current batch. | "Keep importing" / "Cancel import" (busy "Cancelling...") |
| `FAILED` | Cancel this import? | It won't be retried. Rows already imported stay in the dataset, and its fields can be edited again. | "Don't cancel" / "Cancel import" (busy "Cancelling...") |

Results: response `CANCELLED` (from `PENDING` or `FAILED`): write it (no toast: the announcement says it), focus returns to the dialog's trigger if it still exists, else to the progress card's badge (`tabIndex={-1}` wrapper; the dialog's `finalFocus`). Response `PROCESSING` (cancel requested): the button turns into disabled "Cancelling..." with a spinner (`focusableWhenDisabled`, so focus stays on it) until the status is terminal; no toast (the status line and the announcement say it). 409 `INVALID_STATE`: dialog error "This import already finished, so it can't be cancelled.", `confirmDisabled`, refetch. Network: `NETWORK_COPY` in the dialog.

**Retry import** (`default`, FAILED only, busy "Retrying..."): `POST /retry`. Success: write `PENDING`, polling resumes, `toast.success("Import queued again")`, focus stays (the button unmounts with `FAILED`, so focus the progress card's badge wrapper). Errors under the card's actions as `Alert variant="destructive"`, `role="alert"`: 409 `INVALID_STATE` "This import changed in another tab or window. The page now shows its current status." (refetch); 503 `QUEUE_UNAVAILABLE` "The import couldn't be restarted. Try again."; network `NETWORK_COPY`.

**Download failed rows**: `<a href="/api{apiPath`/orgs/${orgId}/imports/${id}/failed-rows.csv`}" download>` styled `buttonVariants({ variant: "outline" })`, `Download` icon (`aria-hidden`), `h-11 md:h-8`. Shown only at a terminal status with rows with errors (section 0). `ponytail:` a plain link streams the file without holding it in memory, but an error response (429 after 10 downloads a minute or 2 at once, or a 401) isn't shown inline; the browser handles it. Move to a `fetch` + `Response.body` stream if users hit it.

### Timings card

`Card`, `CardTitle` "Timings" (`role="heading" aria-level={2}`), `<dl>` of label (`text-sm text-muted-foreground`) over value (`text-sm tabular-nums`), `formatDateTime`:

| Label | Value | Missing |
|---|---|---|
| Created | `createdAt` | n/a |
| Validated | `validatedAt` | n/a after confirm |
| Queued | `queuedAt` (the latest queueing; a retry moves it) | n/a |
| Started | `startedAt` (the first start; retries keep it) | "Not yet" while `PENDING`; "Didn't start" when cancelled from the queue |
| Finished | `finishedAt` | "Not yet" |
| Duration | `formatDuration(finishedAt - startedAt)` | "Still running" while `PROCESSING` with `startedAt` set; "Not started" only when `startedAt` is null |

No live-ticking duration (it would re-render every second for no decision the user makes).

### Row errors section

`h2` "Row errors" (`text-lg font-semibold`), then a description by status:
- `PENDING`, `PROCESSING`: "Rows that failed validation, plus any that fail while importing. Updated when the import finishes."
- `COMPLETED`, `COMPLETED_WITH_ERRORS`: "Every row that wasn't imported, and why."
- `FAILED`, `CANCELLED`: "Every row with an error, including rows the import didn't reach."

Then `ErrorsSection showStage`. Below the breakdown, one `text-sm text-muted-foreground` line when any error has `phase: "IMPORT"`: "Stage Import means the value was imported by someone else after this file was validated." The errors query refetches once when the status becomes terminal (section 0), never on the 2 s poll.

Empty, non-terminal: `EmptyState` icon `ListChecks` "No row errors so far" / "Rows that fail while importing will be listed here." Empty, terminal: "No row errors" / "Every row passed validation."

### States

| State | Treatment |
|---|---|
| Loading | Breadcrumb with a `Skeleton h-4 w-32` for the name, `Skeleton h-8 w-64` for the `h1`, `h-4 w-80 max-w-full` meta line. Progress card: badge-sized skeleton, `h-2` bar skeleton, three `h-8 w-20` figures. Timings: six label/value skeleton pairs. Errors: as `ErrorsSection` loading. `aria-busy` on the page column. |
| Load error | `LoadError title="Couldn't load this import"` in place of everything under the breadcrumb (`h1` "Import"). |
| Not found (404, another org's id, deleted with its dataset) | The not-found page. |
| Draft id | `router.replace` to the wizard (section 0). |
| Poll failure | Section 0 note under the progress line; data kept. |
| Action in flight | Button spinner and progressive label, disabled (`focusableWhenDisabled`). |
| Dataset name for field labels unavailable | The Field column falls back to `fieldKey`. |

### Content

| Item | Copy |
|---|---|
| Breadcrumb | Imports / {fileName} |
| Meta | Into {datasetName}. {rowCount} rows, {size}. |
| Progress line | {processed} of {rowCount} rows processed ({pct}%) |
| Counts | Processed; Imported; Failed |
| Buttons | Cancel import; Retry import; Download failed rows; Keep importing; Don't cancel |
| Busy | Cancelling...; Retrying... |
| Toasts | Import queued again |
| Timings | Timings; Created; Validated; Queued; Started; Finished; Duration; Not yet; Didn't start; Still running; Not started |
| `<title>` | {fileName} - {orgName} - DataBridge |

### Accessibility

- Focus order: shell, breadcrumb link, dataset link in the meta line, card actions (Retry, Cancel, Download), the errors filter, the errors table frame, pagination.
- Progress: a labelled `progressbar` with a text value; the same value is visible as text. Status changes and milestones go to the polite region (section 0), throttled to three progress messages per run.
- The FAILED Alert and the CANCELLED/COMPLETED lines are plain content on load, never live regions.
- 390: action buttons `h-11` full width; table rows `py-3`.

---

## 4. `/orgs/[orgId]/dashboard`

**Goal:** see at a glance how the organization's imports are going. **Primary action:** "New import".

### Layout per breakpoint

In the shell. `mx-auto w-full max-w-7xl min-w-0`, `gap-6`. Header: `h1` "Dashboard", description "Imports in {orgName}.", `default` link "New import". Then the stat tiles, then the activity chart card and the recent imports card: `xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-6` (side by side at `xl`, stacked below).

| Width | Change |
|---|---|
| 390 | Tiles `grid-cols-2 gap-4` (3 rows). Chart card full width, `h-64` plot. Recent imports below as a list. "New import" `h-11 w-full` under the description. |
| 768 | Tiles `grid-cols-2` (`lg:grid-cols-3` starts at 1024). Chart and recent stacked. |
| 1440 | Tiles `xl:grid-cols-6` in one row. Chart (two thirds) and recent imports (one third) side by side. |

### Wireframes

```
1440 px
|  Dashboard                                                        [New import] |
|  Imports in Acme Corp.                                                         |
|  +-----------+ +-----------+ +-------------+ +-----------+ +-----------+ +-----------+ |
|  | Total     | |(v)Complet.| |(!)Completed | |(x) Failed | |(o) Queued | | Records   | |
|  | imports   | |           | |with errors  | |           | |or process.| | processed | |
|  | 132       | | 98        | | 21          | | 6         | | 2         | | 1,204,880 | |
|  | Including | |           | |             | |           | |           | |           | |
|  | 5 cancel. | |           | |             | |           | |           | |           | |
|  +-----------+ +-----------+ +-------------+ +-----------+ +-----------+ +-----------+ |
|  +--------------------------------------------------+ +------------------------+ |
|  | Imports per day                                  | | Recent imports  View all| |
|  | Last 30 days, by UTC date                        | | customers-dec.csv       | |
|  | 8 -|                                   _         | | [o Processing]          | |
|  |    |                        _         | |  _     | | Customers, 9 Dec, 14:05 | |
|  | 4 -|       _      _        | |  _     | | | |    | | products-q4.csv         | |
|  |    |  _   | |    | |  _    | | | |    | | | |    | | [v Completed]           | |
|  | 0 -+--+---+-+----+-+--+----+-+-+-+----+-+-+-+--  | | Products, 8 Dec, 09:12  | |
|  |    17 Nov    27 Nov    7 Dec      16 Dec         | | ...                     | |
|  | [] Completed [] Completed with errors [] Failed  | |                         | |
|  | [] Cancelled [] Queued or processing             | |                         | |
|  | > Show daily numbers                             | |                         | |
|  +--------------------------------------------------+ +------------------------+ |

390 px
| Dashboard                          |
| Imports in Acme Corp.              |
| [          New import            ] |
| +---------------+ +---------------+ |
| | Total imports | |(v) Completed  | |
| | 132           | | 98            | |
| | Including 5   | |               | |
| | cancelled     | |               | |
| +---------------+ +---------------+ |
| (two more rows of two tiles)       |
| +--------------------------------+ |
| | Imports per day                | |
| | Last 30 days, by UTC date      | |
| | (30 bars, about 8 px each)     | |
| | legend wraps to three lines    | |
| +--------------------------------+ |
| +--------------------------------+ |
| | Recent imports       View all  | |
| | ...                            | |
| +--------------------------------+ |
```

### Hierarchy

1. `h1` and "New import".
2. The six stat figures (`text-3xl`, the largest numbers on the page).
3. The chart's bars, then the recent imports list.

### Stat tiles (`StatTiles`)

Design-system section 8: six `Card`s, `CardDescription` label with the tone icon (`aria-hidden`, `size-4`), `CardTitle` figure in the stat style, figures always `foreground` (only the icon is tinted). Each tile is a `<div role="group" aria-labelledby>` so "Failed, 6" reads together; the six sit in a `<section aria-label="Import totals">`.

| Tile | Figure | Icon and tone |
|---|---|---|
| Total imports | `totals.total`; footer `text-xs text-muted-foreground` "Including {cancelled} cancelled" when `cancelled > 0` | `FileUp`, `muted-foreground` |
| Completed | `totals.completed` | `CircleCheck`, `success` |
| Completed with errors | `totals.completedWithErrors` | `TriangleAlert`, `warning` |
| Failed | `totals.failed` | `CircleX`, `destructive` |
| Queued or processing | `totals.inProgress` | `LoaderCircle` (not spinning: the dashboard is a snapshot), `info` |
| Records processed | `totals.recordsProcessed` | `Rows3`, `muted-foreground` |

Figures use `formatCount` up to 999,999. From 1,000,000 they use `Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 })` ("1.2M") with the exact number in `title` and in an `sr-only` span (the visible compact text gets `aria-hidden`). A tile is about 140 px wide inside its 16 px card padding at both 390 (two columns) and 1440 (six columns beside the sidebar), and "1,204,880" at `text-3xl` doesn't fit; in practice only Records processed gets there.

Two settled differences from section 8's tile list, both copy only: the in-progress tile says "Queued or processing" (it counts `PENDING` and `PROCESSING`, and the chart legend already uses those words), and `cancelled` is shown as the Total tile's footer, so every `totals` key appears (plan task 23) without a seventh tile that wouldn't fit one row at 1440.

### Activity chart (`ActivityChart`, shadcn `chart` on Recharts)

User ruling (Task 23): the chart is the shadcn `chart` component on Recharts, as plan task 23 and design-system section 8 say, not CSS bars. It keeps everything else: series and colours, stack order (bottom to top: completed, completed with errors, failed, cancelled, queued or processing), legend always visible, a screen-reader summary, per-day tooltips, the daily numbers table, no animation.

- `Card`: `CardTitle` "Imports per day" (`role="heading" aria-level={2}`), `CardDescription` "Last 30 days, by UTC date" (the API buckets by UTC day, `dashboard.service.ts:28`).
- `<figure>` containing the plot, the legend and the details table. The plot is `<div role="img" aria-label="{summary}">`, summary = section 8's sentence: "{total} imports in the last 30 days: {n} completed, {n} completed with errors, {n} failed, {n} cancelled, {n} in progress." Its children are presentational, so the `BarChart` gets `accessibilityLayer={false}` (Recharts 3 otherwise makes the SVG a `role="application"` tab stop); keyboard and screen-reader users get the numbers from the summary and the table.
- Lazy: the plot (`components/dashboard/activity-plot.tsx`, the only module that imports `recharts`) loads through `next/dynamic` with `ssr: false`, so Recharts stays out of the route's initial JS. Its `loading` fallback is a `Skeleton` of the plot's exact height, `h-64 md:h-72`, and the `role="img"` wrapper has the same height, so nothing shifts when it arrives.
- Plot: `ChartContainer config={series}` (`aspect-auto h-64 md:h-72 w-full`), stacked `Bar`s with one `stackId`, fill `var(--color-{key})` from section 8's config, `stroke="var(--background)" strokeWidth={1}` so segments don't rely on hue, `isAnimationActive={false}`. `CartesianGrid vertical={false}`; `YAxis allowDecimals={false}`, no tick or axis lines; `XAxis` ticks "17 Nov" (`Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", timeZone: "UTC" })`), `interval="preserveStartEnd"`, `minTickGap={24}`.
- Tooltip: `ChartTooltip` with `ChartTooltipContent`, cursor `var(--muted)`. It shows the day ("8 Dec") and only the series with imports that day; a day with none shows no tooltip. Mouse users get the per-day numbers; the table below gives them to everyone.
- Legend: a plain `<ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">` outside the lazy plot (so it renders with the page, not with the chunk), each item a `size-2.5 rounded-sm` swatch (`aria-hidden`) and the series label. Always visible.
- "Show daily numbers": a native `<details>` under the legend. `<summary>` `text-sm` "Show daily numbers"; inside, a `TableFrame scrollLabel="Daily import numbers"` table with `<caption className="sr-only">Imports per day, last 30 days</caption>` and columns Date, Completed, Completed with errors, Failed, Cancelled, Queued or processing, Total (numbers right aligned, `tabular-nums`). Only days with at least one import, newest first. No JS.
- Empty (all 30 days zero): the plot, legend and details are replaced by `EmptyState` icon `ChartColumn`: "No imports in the last 30 days" / "Imports you start will show up here by day." / `outline` link "New import" (design-system section 13). Recharts is never loaded then.

### Recent imports (`RecentImports`)

`Card`: `CardTitle` "Recent imports" (`role="heading" aria-level={2}`), `CardAction` with a `textLink` "View all" to `/imports` (`aria-label="View all imports"`). Content: `<ul className="divide-y">`, one `<li className="py-3">` per `recent` item:
- Line 1: `Link` to `/imports/{id}`, `font-medium truncate` + `title`, then `ImportStatusBadge` (`flex flex-wrap items-center gap-x-2 gap-y-1`).
- Line 2: `text-sm text-muted-foreground tabular-nums`: "{datasetName}, {formatDateTime(createdAt)}", the dataset name `truncate`.
- Empty: `EmptyState` icon `FileUp` "No imports yet" / "Your five latest imports will be listed here." / no action.

A list rather than a table: five items, and at 390 a table would scroll sideways for no gain.

### Data and refresh

One query, `["dashboard", orgId]`, `GET /dashboard`. Refetches every 10 s while `totals.inProgress > 0` (section 0), so the queued tile, chart and badges catch up without a reload; no announcement.

### States

| State | Treatment |
|---|---|
| Loading | Header renders. Tiles: real labels and icons with a `Skeleton h-9 w-20` figure; the Total tile keeps its footer line (`Skeleton h-4`, and an empty `min-h-4` line when nothing was cancelled). Chart card: real title and description, `Skeleton` filling the plot height, the real legend, and a `Skeleton` the height of the "Show daily numbers" row. Recent: five rows of `Skeleton h-4 w-48` and `h-4 w-32`, each line 20 px like a loaded row. `aria-busy` on each card. Nothing moves when the data lands. |
| Error | One `LoadError title="Couldn't load the dashboard"` in place of tiles, chart and recent. Header stays. |
| Empty (no imports ever) | Tiles show 0 (and no cancelled footer); chart and recent show their empty states. |
| Refetch | Silent: values update in place. |

### Content

| Item | Copy |
|---|---|
| Title / description | Dashboard / Imports in {orgName}. |
| Button | New import |
| Tiles | Total imports (Including {n} cancelled); Completed; Completed with errors; Failed; Queued or processing; Records processed |
| Chart | Imports per day; Last 30 days, by UTC date; legend Completed, Completed with errors, Failed, Cancelled, Queued or processing; Show daily numbers |
| Recent | Recent imports; View all |
| `<title>` | Dashboard - {orgName} - DataBridge |

### Accessibility

- Focus order: shell, "New import", "Show daily numbers", "View all", one link per recent import. Tiles and the plot have no focusable parts.
- The chart's information is available three ways without colour: the `role="img"` summary, the always-visible legend labels, and the daily numbers table. Fills are 5.5:1 or more against `card` (section 2).
- The in-progress icon doesn't spin here; the badges in the recent list do (stock), and reduced motion freezes them.

---

## 5. Accessibility, cross-screen checks

- **Contrast:** only design-system section 2 pairs. Badges use the section 7 tone classes (4.87:1 and up). Error cells and Alerts use `destructive` on `card`/`background` (5.38:1 or more). The upcoming stepper labels, help lines and meta use `muted-foreground` (5.05:1 or more). Chart fills and status icons are 3:1 or more against `card`. The progress indicator (`primary`) against its `muted` track is far above 3:1, and its value is also text.
- **Status never colour alone:** badges (icon and label), error cells (icon and "Error:" text), chart (legend, summary, table), tiles (labels).
- **Focus:** stock ring everywhere, including the drop zone (`has-[input:focus-visible]`), the table frames and `focusableWhenDisabled` buttons (section 15 ring rule). Step changes focus the step heading; dialogs return focus to their trigger or a named fallback.
- **Labels:** every select, input and the file input have labels. Icon-only controls: transform Move up / Move down / Remove per transform, "Edit transforms for {field}", pagination below `sm`, "View all imports".
- **Touch targets:** below `md`, bar and action buttons `h-11`, Edit `h-11`, dialog icon buttons `size-11`, table rows `py-3`, recent items `py-3`.
- **No drag required:** the drop zone has the file picker; transforms reorder with buttons.
- **Announcements:** one polite region per page; status changes plus at most three progress milestones per run; never the state found on load. Errors that need action are `role="alert"`; Alerts present on load are not live.
- **Motion:** spinners only; the chart and steps don't animate; the global reduced-motion rule covers the rest.

## 6. Backend gaps

None blocks these screens; each has the fallback written above. Listed so the main session can decide whether to close them.

1. **A resumed draft has no sample rows.** `sampleRows` is only in the upload response (`apps/api/src/imports/imports.service.ts:140`); `GET /imports/:id` doesn't carry it (`imports.service.ts:340-349`), and `POST /preview` returns transformed `values` only (`imports.service.ts:224-229`). So after a refresh or a lock-banner link, step 3 can't show the file's rows (acceptance criterion 4 is met at upload time) and step 4 has no "Example:" hints. Fallback: the header-name list in step 3. Smallest fix: add the raw `cells` to each preview row at `imports.service.ts:229` (`rows.push({ rowNumber, cells: cells.slice(0, imp.headers.length).map(sampleCell), values, errors })`, capped the way line 185 caps the upload sample); the wizard would then call preview on resume to rebuild the sample.
2. **A resumed draft that was never validated has no suggested mapping.** `suggestedConfig` is only in the upload response (`imports.service.ts:140`) and `config` stays `null` until the first `PUT /config`, which only accepts a complete mapping (`imports.service.ts:206-207`). So a refresh on step 4 loses the auto-matches. Fallback: start unmapped with the type's default transforms (section 1, step 4). Smallest fix: store `suggestedConfig` as the draft's `config` in the upload's final update (`imports.service.ts:136-139`); `validate` already re-checks the saved config's problems (`imports.service.ts:252-256`).
3. **No way to list drafts.** History accepts only the six confirmed statuses (`imports.service.ts:41, 54`), and drafts appear nowhere else except the dataset lock banner, which shows only `VALIDATING`/`VALIDATED`, at most five, and only to Owners and Admins (`briefs/datasets.md` section 3). A Member who leaves a `VALIDATED` draft can't get back to it, and it keeps the dataset's fields locked until an Owner or Admin discards it from the banner. Accepted for the MVP unless the main session wants a "your drafts" list.
4. **The detail response has no creator name.** `GET /imports/:id` returns `createdById` only (`imports.service.ts:341-345`), while history items carry `createdBy: { id, name }` (`imports.service.ts:78`). The detail page therefore doesn't show who started the import. Adding `createdBy: { select: { id: true, name: true } }` to the `include` would let it.

Not gaps, but contract facts the builders must respect: the multipart field order (`upload.ts:56`); `breakdown` counts errors, not rows (`imports.service.ts:364`); history and dashboard days are UTC (`imports.service.ts:50, 323`; `dashboard.service.ts:28`); a validation failure shows as `DRAFT` plus `lastError`, not as a status of its own (`validation.job.ts:141`).

## 7. Checks

| Check | Result |
|---|---|
| Every token is in `design-system.md` or listed as new | Pass. No new tokens. Section 15 gains two rows (wizard footer, wizard container queries) and one widened row (sticky bar scroll padding). |
| Every status in the backend enum has a look and a set of actions | Pass: section 0 status matrix, all nine statuses. |
| Every interactive element has hover, focus-visible, disabled and loading | Pass: shell and datasets section 0 tables plus the table in section 0 here. |
| Every data view has empty, loading and error | Pass: wizard (datasets, dataset fields, draft, templates, preview, mapping preview, errors), history, detail (import, errors), dashboard (tiles, chart, recent). |
| 390 px: no horizontal page scroll, primary visible without scrolling | Pass. Every wide table scrolls inside `TableFrame`; mapping rows stack into 358 px blocks; the chart's 30 bars fit in about 310 px. Wizard primaries are in the sticky bar (step 2's is the drop zone button near the top); "New import" sits under the history and dashboard headers; Retry is the first full-width button in the detail card. |
| Polling stops at a terminal status; errors paginated server-side; no list renders thousands of rows; the chart library stays out of initial JS | Pass: section 0 performance rules. |
| Progress announcements polite and throttled; focus managed between steps; keyboard-usable drop zone | Pass: sections 0 and 1. |
| No em dashes in the brief or its copy | Pass. |

## 8. Open questions

1. **Chart without Recharts.** Settled by the user: shadcn `chart` on Recharts, loaded lazily (section 4).
2. **Backend gaps 1 and 2** are each a one-line change that would make resume as good as a fresh upload. Close them before task 21, or ship the fallbacks?
3. **UTC days.** History filters and the chart use UTC days, labelled as such ("Dates are UTC days.", "by UTC date"). Accept the labels, or ask the API for a time zone parameter?
