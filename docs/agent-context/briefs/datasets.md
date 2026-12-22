# Brief: datasets list, create dataset, dataset detail

Plan task 18. Built by task 19 (`/orgs/[orgId]/datasets`, `/datasets/new`, `/datasets/[datasetId]`, `components/datasets/*`).

Follow `docs/agent-context/design-system.md` first, and `briefs/shell-auth-org.md` section 0 for shared rules (error envelope, generic copy, role gating, interaction states table). This brief only adds what those leave open. It adds no color, type, radius or shadow tokens. It adds one shared map (`fieldTypes`, design-system section 6) and two recorded exceptions (design-system section 15). Every API field, limit and error code named here exists in `apps/api/src/datasets` and `apps/api/src/templates` as of this brief.

Vocabulary: **Create dataset**, **Save changes**, **Discard changes**, **Delete dataset**, **Add field**, **Delete template**, **Import a CSV**. Field types are shown as **Text**, **Number**, **Email**, **Date**, **True/false** (API `STRING`, `NUMBER`, `EMAIL`, `DATE`, `BOOLEAN`).

---

## 0. Shared rules for these screens

### API contracts consumed

All under `/api/orgs/:orgId`. Errors arrive as `{ statusCode, code, message, details? }`. Any non-member gets 404 (renders the stock not-found page, as in the shell).

| Call | Roles | Success | Errors the UI handles |
|---|---|---|---|
| `GET /datasets` | all | `[{ id, name, description, recordCount, updatedAt, fieldCount }]`, sorted by name, **first 200 only** | network |
| `POST /datasets` `{ name, description?, fields }` | OWNER, ADMIN | 201, the full dataset (as GET one) | 400 `VALIDATION_FAILED`, 409 `NAME_TAKEN`, 403 `FORBIDDEN` |
| `GET /datasets/:id` | all | `{ id, name, description, createdAt, updatedAt, recordCount, fields: [{ id, key, label, type, required, unique, position }], locked: { hasRecords, hasActiveImport, activeImports: [{ id, status, fileName, createdAt }] } }`. `activeImports` are the imports holding the schema lock (`VALIDATING`, `VALIDATED`, `PENDING`, `PROCESSING`, `FAILED`), newest first, **at most 5**. | 404 `NOT_FOUND` |
| `PATCH /datasets/:id` `{ name?, description? }` (`description: null` clears it) | OWNER, ADMIN | the full dataset | 400, 409 `NAME_TAKEN`, 403, 404 |
| `PUT /datasets/:id/fields` `{ fields: [{ id?, key, label, type, required, unique }] }`. Array order is the position. `id` = existing field, no `id` = new field, an existing id left out = delete. | OWNER, ADMIN | the full dataset | 409 `SCHEMA_LOCKED` with `details.reason` one of `IMPORT_IN_PROGRESS`, `RECORDS_FIELD_DELETE`, `RECORDS_FIELD_CHANGE`, `RECORDS_NEW_FIELD_RULES`; 400 `VALIDATION_FAILED` (zod `details` array, or `details.reason` `UNKNOWN_FIELD_ID` for a field someone else deleted); 403, 404 |
| `DELETE /datasets/:id` | OWNER, ADMIN | 204 | 409 `DATASET_BUSY`, 403, 404 |
| `GET /datasets/:id/records?page&pageSize` | all | `{ items: [{ id, rowNumber, importId, data, createdAt }], total, page, pageSize }`, newest first | 400 when `(page - 1) * pageSize >= 10000`, 404 |
| `GET /datasets/:id/templates` | all | `[{ id, name, config: { mappings: [{ fieldKey, sourceColumn, transforms }] }, createdAt }]`, sorted by name, first 200 | 404 |
| `DELETE /datasets/:id/templates/:templateId` | **all** | 204 | 404 `NOT_FOUND` |

Limits the client mirrors (the API stays the authority):

| Value | Rule |
|---|---|
| Dataset name | trimmed, 1 to 100 chars, unique in the org (case-sensitive) |
| Description | trimmed, up to 1,000 chars, optional. Create: omit when empty. Edit: send `null` when cleared. |
| Fields | 1 to 100 per dataset; keys unique within the dataset |
| Field key | `^[a-z][a-z0-9_]{0,62}$`: 1 to 63 chars, lowercase letters, digits, `_`, starting with a letter |
| Field label | trimmed, 1 to 100 chars |
| Records page | `pageSize` 50 (API default). Last reachable page is 200 (10,000 records). |

### URL contract with the imports pages (agreed; plan task 20 honours it)

| URL | Meaning |
|---|---|
| `/orgs/{orgId}/imports/new?datasetId={id}` | Opens the wizard with this dataset preselected. Used by the Records empty state. |
| `/orgs/{orgId}/imports/new?importId={id}` | Resumes a draft (`VALIDATING`, `VALIDATED`), where it can be finished or discarded. Used by the lock banner. |
| `/orgs/{orgId}/imports/{id}` | Import detail (`PENDING`, `PROCESSING`, `FAILED`), where it can be cancelled. Used by the lock banner. |

Query keys: `["datasets", orgId]` (plan), `["dataset", orgId, datasetId]`, `["records", orgId, datasetId, page]`, `["templates", orgId, datasetId]`. After any dataset write: `setQueryData` on `["dataset", ...]` with the response and invalidate `["datasets", orgId]`.

### Permissions (mirrors of spec section 8)

- `canManageDatasets = role in { OWNER, ADMIN }`. Add it to `lib/roles.ts` next to `canInvite`.
- MEMBER: no "Create dataset", the Schema tab is a read-only table (section 3), no "Delete dataset". Hidden, not disabled (design-system section 9).
- Templates: every role sees "Delete template" (the API allows it; confirmed by the main session).
- A MEMBER who opens `/datasets/new` directly sees section 2's "not allowed" state.
- 403 `FORBIDDEN` on any write: shell brief section 0 copy, then invalidate `["org", orgId]` so the role-gated UI updates.

### Field type map (new shared pattern, `lib/field-types.ts`)

One map, read by the field editor, the read-only schema table and the records table. Order is the select's option order.

| Type | Label | Records cell |
|---|---|---|
| `STRING` | Text | As stored, `truncate` + `title` |
| `NUMBER` | Number | `Intl.NumberFormat(undefined, { maximumFractionDigits: 20 })` ("1,234.5"), `text-right tabular-nums`. The default 3 fraction digits would round stored values. |
| `EMAIL` | Email | As stored, `truncate` + `title`. Plain text, not a `mailto:` link (50 extra tab stops per page). |
| `DATE` | Date | Stored as `YYYY-MM-DD`. `<time dateTime="2026-12-08">` showing `Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" })` ("8 Dec 2026"). `timeZone: "UTC"` is required: without it the date shifts back a day west of UTC. `whitespace-nowrap tabular-nums`. |
| `BOOLEAN` | True/false | "True" or "False" as plain text. No icon, no color. Same words as the CSV values and the "Invalid true/false value" error label. |

Every type: `null`, or a key missing from `data` (records imported before an optional field was added), renders an empty cell containing `<span className="sr-only">Empty</span>`. A value whose JS type doesn't match the field type (shouldn't happen) renders `String(value)`.

### Unsaved changes (create page and Schema tab)

The form is dirty when its values differ from the starting point: the blank create form, or the last saved dataset. While dirty:

1. A `beforeunload` listener asks the browser's own question on reload, tab close or a typed URL.
2. A capture-phase `click` listener on `document` catches clicks on every same-origin `<a href>`, inside the form or outside it: sidebar, breadcrumb, user menu "Profile", the lock banner's import links. It calls `preventDefault()` and opens the **Discard dialog**. "Discard changes" in the dialog clears the dirty state, then `router.push(href)`. Modifier clicks (Ctrl, Cmd, Shift, middle button) open a new tab and aren't intercepted.
3. "Cancel" (create page) and "Discard changes" (Schema tab bar) open the same dialog. When the form isn't dirty, "Cancel" navigates straight away.
4. Switching tabs on the detail page is not a navigation: the Schema panel uses `keepMounted`, so the draft survives a visit to Records or Templates without a prompt.

The org switcher and "Log out" ask through the same dialog (`guardAction`) and act once it's confirmed. The browser Back button is not guarded: the App Router has no navigation-blocking API, and its popstate listener restores the previous page as the event fires. Reload and closing the tab still get the browser's prompt.

**Discard dialog:** `ConfirmDialog` (`components/confirm-dialog.tsx`), `variant="destructive"`. Title "Discard unsaved changes?" Description "Your changes to {datasetName} haven't been saved." (create page: "This dataset hasn't been created yet."). Buttons "Keep editing" (Cancel slot, focused first) and "Discard changes". Discarding is local and instant, so the dialog has no busy state.

**`ConfirmDialog` prop change** (the only edit to `components/confirm-dialog.tsx`): add optional `cancelLabel` (default "Cancel"), and make `busy` (default `false`) and `busyLabel` optional. The Discard dialog passes neither.

### Sticky action bar (create page and Schema tab)

The form's submit row is `sticky bottom-0 z-10 border-t bg-background py-3` at every width, with `data-sticky-actions` on it. It's the last child of the `<form>`, so it sticks while the form is on screen and settles under the form when the user scrolls to the Delete card.

- 390: two buttons side by side, each `flex-1 h-11`, secondary left, primary right. No status text.
- `sm`+: `flex items-center justify-end gap-2`, installed button height. On the Schema tab a `text-sm text-muted-foreground` "Unsaved changes" sits at the left (`mr-auto`) while dirty.
- So a focused control is never hidden under the bar or the sticky top bar (`h-14`), `globals.css` gets one rule: `html:has([data-sticky-actions]) { scroll-padding-block: 3.5rem 5rem; }` (recorded in design-system section 15).

### Tokens used (all screens)

All from `design-system.md`. **New tokens: none.**

- Color: `background`, `foreground`, `card`, `popover`, `primary`, `primary-foreground`, `muted`, `muted-foreground`, `accent`, `destructive`, `border`, `input`, `ring`.
- Type: page title (`pageTitle` from `components/public-column.tsx`), section title `text-lg font-semibold`, `CardTitle`, body `text-sm`, description `text-sm text-muted-foreground`, `tabular-nums` on counts, dates and positions. No Geist Mono: keys and record values aren't raw CSV.
- Spacing: steps `1`, `2`, `3`, `4`, `6`, `8`. Page wrapper `p-4 md:p-6`, sections `gap-6`.
- Radius and shadow: installed component defaults; `rounded-lg border` for the table frame and the field blocks below `xl`; `rounded-xl` cards.
- Widths: list and detail pages `mx-auto w-full max-w-7xl`. Create page and the Schema tab's form `max-w-5xl` (exception, design-system section 15: the field row needs about 900 px at `xl`). Inside it, the Details card keeps the form rule, `max-w-2xl`; only the Fields card (and the banner and bar) use the full `max-w-5xl`.

### Components

Install in `apps/web`: `tabs`, `checkbox`, `textarea`, `breadcrumb`.

Reuse as they are:
- `components/confirm-dialog.tsx` `ConfirmDialog` (delete dataset, delete template, discard), with the prop change above.
- `components/form-field.tsx`: `FormField` (Name), `useInvalidSubmitStatus` (every form; see section 3 for nested field errors), `FieldSkeleton` (loading form fields).
- `components/members/parts.tsx`: `TableFrame`, `SkeletonRows`, `LoadError`, `formatDate`, `formatDateTime`. Import them from there; moving them is not part of this task. `TableFrame` needs one new prop, `ref` (React 19 ref-as-prop, passed to its scroll `div`), so the records table can focus its frame after a page change.
- `components/public-column.tsx` `pageTitle`; `components/spinner.tsx` `Spinner`.
- `lib/api.ts`: `api`, `apiPath`, `errorCopy`, `isApiError`, `NETWORK_COPY`. `validationErrors` only maps `path[0]`. Field errors arrive as `["fields", 3, "key"]`, so the create and Schema forms map `details` themselves (section 2, server errors).
- `app/not-found.tsx` for a 404 dataset.
- `ImportStatusBadge` (design-system section 7) for the lock banner's import list. Plan task 22 owns it at `components/imports/import-status-badge.tsx`; if task 19 lands first, create it there exactly per section 7 and task 22 reuses it.

New, screen-local in `components/datasets/`:
- `FieldEditor`: the rows, add, reorder and remove, shared by the create page and the Schema tab (plan task 19). Props: `form` (the react-hook-form instance; a row is saved when its `fieldId` is set), `lock: "none" | "records" | "import"` (`"none"` on create), `announce` (the editor's polite status region), `addRef` (the "Add field" button, for focus after a remove or an empty-list submit).
- `RecordsTable`, `TemplatesTable`, `SchemaTable` (read-only, MEMBER), `LockBanner`, `useUnsavedChangesGuard(dirty)`.
- `TablePagination` in `components/table-pagination.tsx`: the design-system section 10 pagination. Built here first; plan task 22 reuses it. Props `{ page, pages, total, noun: "records" | "imports", onPage }`.

### Interaction states

As shell brief section 0's table (buttons, inputs, selects, menu items, table rows, dialogs). Added here:

| Element | Hover | Focus-visible | Disabled | Loading |
|---|---|---|---|---|
| Checkbox (Required, Unique) | installed | installed ring | not used: a locked flag is text (section 3) | n/a |
| Textarea | none | `border-ring` + ring | n/a | n/a |
| Tab trigger | installed | installed ring | n/a | n/a |
| Move up / Move down (`ghost` icon) | `bg-muted` | ring | native `disabled` at the ends (`opacity-50`); focus is moved first (section 3) | n/a |
| Remove field (`ghost` icon) | `bg-muted` | ring | not used: hidden when the field is locked | n/a |
| Add field (`outline`) | `bg-muted` | ring | native `disabled` at 100 fields or under the import lock, with the reason as help text next to it | n/a |
| Save changes | `bg-primary/80` | ring | `focusableWhenDisabled` + `data-disabled:opacity-50` (design-system section 15) while clean or busy, so focus stays on it after a save | spinner + "Saving..." |
| Discard changes (Schema bar, `outline`) | `bg-muted` | ring | `focusableWhenDisabled` + `data-disabled:opacity-50` while clean or saving. After the Discard dialog's confirm the form is clean, so the button disables and focus returns to it without dropping to `<body>`. | n/a (discarding is instant) |
| Breadcrumb link | `text-foreground` (installed) | ring | n/a | n/a |

---

## 1. `/orgs/[orgId]/datasets` (list)

**Goal:** find a dataset and open it. **Primary action:** "Create dataset" (Owner, Admin). Members have no primary here.

### Layout per breakpoint

In the shell. `mx-auto w-full max-w-7xl`, `gap-6`. Page header per design system: `h1`, description, "Create dataset" on the right. Then the table.

| Width | Change |
|---|---|
| 390 | Button wraps under the description, `h-11 w-full`. Table scrolls inside its frame, no columns hidden, rows `py-3`. |
| 768 | Header on one line, button `md:w-auto md:h-8`. Table scrolls if the description column needs it. |
| 1440 | Table fits. |

### Wireframes

```
1440 px, Admin
|  Datasets                                                [Create dataset]  |
|  The fields each import is checked against.                                |
|  +----------------------------------------------------------------------+  |
|  | Name          Description                  Fields   Records  Updated  |  |
|  | Customers     People who bought from us       6      40,000  8 Dec 2026|  |
|  | Products      Catalogue with SKU and price    5         312  9 Dec 2026|  |
|  +----------------------------------------------------------------------+  |

390 px
| Datasets                           |
| The fields each import is checked  |
| against.                           |
| [         Create dataset         ] |
| +--------------------------------> |  scrolls inside the frame
| | Name        Description      ... |
| | Customers   People who bou...    |
| +--------------------------------> |
```

### Hierarchy

1. `h1` and the `default` "Create dataset".
2. Dataset names (`font-medium` links).
3. Counts and dates in `tabular-nums`, description muted.

### Table

`<caption className="sr-only">Datasets in {orgName}</caption>`. API order (name ascending). Every row has a focusable link, so the frame needs no `scrollLabel`.

| Column | Content | Width / alignment |
|---|---|---|
| Name | `Link` to `/orgs/{orgId}/datasets/{id}`, `block truncate font-medium` + `title` (`truncate` needs the link to be `block`) | `min-w-48 max-w-64` |
| Description | `text-muted-foreground`, `truncate` + `title`; empty when null | `min-w-64 max-w-96` |
| Fields | `fieldCount` | `text-right tabular-nums` |
| Records | `recordCount`, `Intl.NumberFormat` | `text-right tabular-nums` |
| Updated | `updatedAt`, `formatDate` | `whitespace-nowrap tabular-nums` |

When the response has exactly 200 rows, add under the table: `text-sm text-muted-foreground` "Showing the first 200 datasets by name."

### States

| State | Treatment |
|---|---|
| Loading | Header with the button (managers; role comes from `["org", orgId]`), then `TableFrame busy` with the real header row and `SkeletonRows rows={5} columns={5}`. |
| Error | `LoadError title="Couldn't load datasets"` in place of the table. Header stays. |
| Empty, Owner or Admin | Stock `Empty`, design-system copy: "No datasets yet" / "A dataset defines the fields every imported row must match." / `outline` "Create dataset" (the header button stays the single primary). Icon `Database`. |
| Empty, Member | "No datasets yet" / "Ask an owner or admin to create one." / no action. |
| Refetch | Table `opacity-60`, `aria-busy`. |

### Content

| Item | Copy |
|---|---|
| Title / description | Datasets / The fields each import is checked against. |
| Button | Create dataset |
| Column headers | Name, Description, Fields, Records, Updated |
| Cap note | Showing the first 200 datasets by name. |
| `<title>` | Datasets - {orgName} - DataBridge |

### Accessibility

Focus order: shell, "Create dataset", one link per row. Name links carry the full name as text (truncation is visual only).

---

## 2. `/orgs/[orgId]/datasets/new` (create)

**Goal:** define a dataset's name and fields. **Primary action:** "Create dataset".

### Layout per breakpoint

In the shell. `max-w-5xl`. `Breadcrumb` ("Datasets" link / "New dataset"), then `h1` and description, then a `<form noValidate>` holding two `Card`s and the sticky action bar (section 0):
1. **Details**: Name, Description. This card is `max-w-2xl` (two text inputs don't need more).
2. **Fields**: the `FieldEditor` (section 3 describes it; on this page nothing is locked).

| Width | Change |
|---|---|
| 390 | Cards full width. Field rows are stacked blocks (section 3). Action bar: "Cancel" and "Create dataset" side by side, `h-11`. |
| 768 | Field blocks put Label and Key side by side, Type and the flags on the next line. |
| 1440 | Field rows are single lines with a column header. |

### Wireframe

```
1440 px
|  Datasets / New dataset                                                  |
|  Create dataset                                                          |
|  Name the dataset and define the fields every imported row must match.   |
|  +-----------------------------------------------+                       |
|  | Details                                       |   max-w-2xl           |
|  | Name                                          |                       |
|  | [Customers                                  ] |                       |
|  | Description                                   |                       |
|  | [People who bought from us                  ] |                       |
|  | Optional. Up to 1,000 characters.             |                       |
|  +-----------------------------------------------+                       |
|  +--------------------------------------------------------------------+  |
|  | Fields                                                             |  |
|  | Rows are checked against these fields, in this order.              |  |
|  |  (field editor, section 3)                                         |  |
|  | [+ Add field]                                                      |  |
|  +--------------------------------------------------------------------+  |
|  ------------------------------------------------------------------------|
|                                          [Cancel] [Create dataset]       |  sticky
```

### Hierarchy

1. `h1`.
2. Card titles "Details", "Fields" (`CardTitle` with `role="heading" aria-level={2}`, settings precedent).
3. Inputs.
4. "Create dataset" in the sticky bar, always on screen.

### Behaviour

- Starts with one blank field row (Type Text, both flags off), Name autofocused.
- Description is a stock `Textarea`, `rows={3}`, `maxLength={1000}`, help "Optional. Up to 1,000 characters." always visible and linked by `aria-describedby`.
- Submit: client zod first (section 3 key and label rules, name, description, at least one field, unique keys). Then `POST /datasets`. Success: `setQueryData(["dataset", orgId, id])`, invalidate `["datasets", orgId]`, clear the dirty state, `router.replace("/orgs/{orgId}/datasets/{id}")` (Back returns to the list, not to the spent form), `toast.success("Dataset created")`.
- "Cancel": the Discard dialog when dirty, otherwise straight to the list.

### Server errors

| Response | Where | Copy |
|---|---|---|
| 409 `NAME_TAKEN` | Name field, focused | Another dataset in {orgName} already uses this name. |
| 400 `VALIDATION_FAILED`, `path` `["name"]` / `["description"]` | That field | Client copy for the field (below). |
| 400, `path` `["fields", i, "key" \| "label"]` | Row `i`'s Key or Label | Client copy for that rule. |
| 400, any other path (`["fields"]`: duplicate keys, count) | Alert above the bar | Check the fields: each needs a label and a unique key. |
| 403 | Alert above the bar | Shell brief 403 copy. Invalidate `["org", orgId]`. |
| 429, network, 5xx | Alert above the bar | Shell brief section 0 copy. |

Server field errors call `useInvalidSubmitStatus().announce(message)` and focus the field (nested row errors too: section 3, "Announcing nested errors"). The Alert (`role="alert"`) sits at the end of the form, directly above the bar, and is scrolled into view (`block: "nearest"`) when it appears.

Client field copy:

| Field | Copy |
|---|---|
| Name | "Enter a name." / "Name can be up to 100 characters." |
| Description | "Description can be up to 1,000 characters." |
| Field list empty | "Add at least one field." (under the Fields description, linked to "Add field" by `aria-describedby`; focus "Add field") |

### States

| State | Treatment |
|---|---|
| Loading `["org", orgId]` | `FieldSkeleton` for Name and Description, one field block skeleton, bar buttons as `Skeleton` at control height. `aria-busy` on the form. |
| Member (not allowed) | No form. Under the `h1`: `text-sm text-muted-foreground` "Only owners and admins can create datasets." and an `outline` link-button "Back to datasets". |
| Submitting | "Creating..." with spinner, button disabled (`focusableWhenDisabled`). Inputs stay editable. |
| Errors | Above. |
| Empty | n/a (starts with one row). |

### Content

| Item | Copy |
|---|---|
| Breadcrumb | Datasets / New dataset |
| Title / description | Create dataset / Name the dataset and define the fields every imported row must match. |
| Cards | Details; Fields |
| Labels | Name; Description |
| Fields description | Rows are checked against these fields, in this order. |
| Buttons | Cancel; Create dataset (busy "Creating...") |
| Toast | Dataset created |
| `<title>` | Create dataset - {orgName} - DataBridge |

### Accessibility

Focus order: shell, breadcrumb link, Name, Description, field rows (section 3), "Add field", "Cancel", "Create dataset". Each Card is the `<form>`'s section with `aria-labelledby` on its title.

---

## 3. Field editor (`FieldEditor`)

Shared by the create page and the Schema tab. react-hook-form `useFieldArray`. **Trap:** `useFieldArray` writes its own `id` on every item. Keep the server id as `fieldId` (or pass `keyName`), or new and saved fields get mixed up on save.

### Row anatomy

The list is an `<ol aria-label="Fields">` of plain `<li>` elements (no role on the `<li>`, so the list structure stays valid). Each `<li>` holds one `<div role="group" aria-labelledby="{position label id}">` that wraps the row. Controls in DOM order:

1. **Position**: `<span className="tabular-nums"><span className="xl:sr-only">Field </span>{n}</span>`. Visible "Field 2" below `xl`, "2" at `xl`. Field order is a real sequence, so numbering is right here.
2. **Label**: `Input`, `maxLength={100}`.
3. **Key**: `Input`, `maxLength={63}`, `autoCapitalize="none" spellCheck={false}`.
4. **Type**: stock `Select` with the `fieldTypes` options.
5. **Required**: `Checkbox` + label.
6. **Unique**: `Checkbox` + label.
7. **Actions**: `ghost` icon buttons Move up (`ArrowUp`), Move down (`ArrowDown`), Remove field (`Trash2`). `size-11` below `md`, installed icon size at `md`+.

Labels: every control has a real `<label>` (or `FieldLabel`) that is visible below `xl` and `sr-only` at `xl`. At `xl` a column header row ("#", "Label", "Key", "Type", "Required", "Unique") is drawn above the list with `aria-hidden="true"`, so screen readers hear each control's own label once.

### Layout per breakpoint

| Width | Row layout |
|---|---|
| 390 (below `sm`) | Each row is a block, `rounded-lg border p-3 flex flex-col gap-3`: "Field 2" (`text-sm font-medium`), Label, Key, Type (each full width with its label above), then Required and Unique on one line, then the three action buttons right aligned. List `gap-3`. |
| 768 (`sm` to `xl`) | Same block. Label and Key side by side (`sm:grid-cols-2`); Type, Required and Unique on the next line (`sm:grid-cols-2`, Type left, flags right); actions right aligned under them. |
| 1440 (`xl`+) | One line per field, no block border: list in a `rounded-lg border` with `divide-y`, rows `flex items-start gap-3 px-3 py-2`. Widths: position `w-8`, Label and Key `flex-1 min-w-0`, Type `w-36`, Required and Unique `w-20` centered, actions `w-28` right. |

```
1440 px
+-------------------------------------------------------------------------------------+
|  #  Label                Key                  Type         Required  Unique          |
|  1  [Email address   ]   [email_address   ]   [Email    v]   [x]       [x]  [^][v][del]|
|  2  [Full name       ]   [full_name       ]   [Text     v]   [x]       [ ]  [^][v][del]|
|  3  [Signed up       ]   [signed_up       ]   [Date     v]   [ ]       [ ]  [^][v][del]|
+-------------------------------------------------------------------------------------+
[^] Move up, [v] Move down, [del] Remove field (Trash2 icon), [x] checked box
The key is the field's permanent name in stored records. Lowercase letters, numbers
and underscores, starting with a letter. It's filled in from the label.
[+ Add field]

768 px (content about 460 px with the sidebar open)
+----------------------------------------------+
| Field 1                                      |
| Label                  Key                   |
| [Email address     ]   [email_address     ]  |
| Type                   [x] Required          |
| [Email          v]     [x] Unique            |
|                              [^] [v] [del]   |
+----------------------------------------------+

390 px
+----------------------------------+
| Field 1                          |
| Label                            |
| [Email address                 ] |
| Key                              |
| [email_address                 ] |
| Type                             |
| [Email                       v ] |
| [x] Required    [x] Unique       |
|                [^]  [v]  [del]   |
+----------------------------------+
```

The key help paragraph sits once, between the list and "Add field". Each Key input's `aria-describedby` points at it while the key has no error, and at its error when it has one (the `FormField` rule).

### Key rules

- **New rows** (added in this session, no `fieldId`): the key follows the label until the user types in the Key input. Emptying the Key input makes it follow the label again. Derivation: lowercase; Unicode NFKD with combining marks removed; every run of characters outside `a-z0-9` becomes `_`; leading and trailing `_` trimmed; prefix `f_` if it then starts with a digit; cut to 63 characters and trim a trailing `_`. "Email address" gives `email_address`, "Prénom" gives `prenom`, "2024 revenue (€)" gives `f_2024_revenue`. A label of only symbols gives an empty key, which then shows "Enter a key." on submit.
- **Saved fields** (have `fieldId`): the key never follows the label. Relabelling a saved field must not rename its key.
- Validation runs on submit, then on change (react-hook-form defaults). Errors show under the Key input (`FieldError`), the input gets `aria-invalid`, and the first invalid control is focused on submit.

| Rule | Copy |
|---|---|
| Empty | Enter a key. |
| Pattern | Use lowercase letters, numbers and underscores, and start with a letter. |
| Longer than 63 | Use at most 63 characters. |
| Duplicate (shown on every row that shares the key) | Another field already uses this key. |
| Label empty / too long | Enter a label. / Use at most 100 characters. |

**Announcing nested errors.** `useInvalidSubmitStatus().onInvalid` only reads top-level messages, and row errors live at `errors.fields[i].label` and `errors.fields[i].key`. Both forms pass their own `onInvalid` to `handleSubmit`: it looks for the first message in this order, `errors.name`, `errors.description`, then each row in list order (`label` before `key`), then `errors.fields.root` (the empty-list message), and calls `announce(message)` with it. Server row errors (section 2) do the same after their `setError` calls.

### Add, reorder, remove

- **Add field** (`outline`, `Plus` icon) appends a row: empty label, empty key following the label, Type Text, both flags off. Focus moves to its Label input, scrolled into view. At 100 rows: disabled, help text next to it "A dataset can have up to 100 fields."
- **Move up / Move down** swap the row with its neighbour. Move up is disabled on the first row, Move down on the last. After a move, focus goes to the same button in the moved row; if that button is now disabled (the row reached an end), focus goes to the row's other move button. Then a polite `role="status"` region (sr-only, inside the editor) says "{Label or "Field n"} moved to position {n} of {total}." No drag handle, no keyboard shortcuts beyond the buttons.
- **Remove field** removes the row from the draft, no confirm (nothing is saved until "Save changes", and "Discard changes" restores it). Focus goes to the next row's Label, else the previous row's Label, else "Add field". The status region says "Field removed. {total} fields." ("1 field" when one is left; `total` through `Intl.NumberFormat`, like every count in this brief).
- Accessible names: "Move {label} up", "Move {label} down", "Remove {label}", falling back to "field {n}" while the label is empty.
- Reorder is always allowed: under every lock (labels and order are always free).

### Locks (Schema tab only; the create page has none)

Source: `dataset.locked` from `GET /datasets/:id`. The strictest lock wins: `hasActiveImport` first, then `hasRecords`. A locked property is shown as **text**, not as a disabled control: disabled inputs drop to 50% opacity, which fails contrast for something the user needs to read.

| Control | No lock | Records lock (`hasRecords`) | Import lock (`hasActiveImport`) |
|---|---|---|---|
| Label, saved field | Input | Input | Input |
| Key, saved field | Input | Text | Text |
| Type, saved field | Select | Text (type label) | Text |
| Required, Unique, saved field | Checkbox | Text "Yes" / "No" | Text "Yes" / "No" |
| Move up / down | Buttons | Buttons | Buttons |
| Remove, saved field | Button | Not rendered (cell keeps its width) | Not rendered |
| Add field | Enabled | Enabled, help: "New fields must be optional and not unique, because this dataset has records." | Disabled, help: "Fields can't be added until the imports listed above are done." |
| Label of a new row | Input | Input | Input (only rows added before the lock arrived) |
| Key, Type of a new row | Inputs | Inputs | Text (only rows added before the lock arrived) |
| Required, Unique of a new row | Checkboxes | Text (draft value, "No" for rows added under the lock) | Text (only rows added before the lock arrived) |
| Remove, new row | Button | Button | Button (rows added before the lock arrived keep it, so they can be taken out) |
| Name, Description | Inputs | Inputs | Inputs (the API has no lock on them) |

**When a lock arrives mid-edit** (a 409 refetch, or a background refetch while the draft is dirty, kept by `keepDirtyValues`):
- Locked text cells show the **draft** value, not the saved one. An edit made before the lock arrived stays visible, so the user can see what the save is trying to change.
- New rows that already exist keep their Remove button under both locks (rows above).
- The save Alert (section 3, save) stays on screen until "Discard field changes" or the next save attempt, which replaces it. "Discard field changes" resets the fields to the saved list, which also turns the text cells back into saved values.

Text cells keep the control's label in the same place as the inputs: a `block text-sm font-medium` label **above** the value, visible below `xl` and `sr-only` at `xl` (where the hidden column header row shows it). Markup: `<span className="block text-sm font-medium xl:sr-only">Required</span><span>Yes</span>`. The value is `text-sm`, vertically centred to the control height at `xl` so rows line up.

### Lock banner (`LockBanner`)

Stock `Alert` (default variant, not destructive: nothing is wrong), `Lock` icon (`aria-hidden`), at the top of the Schema form above the Details card. The installed Alert hard-codes `role="alert"` (`components/ui/alert.tsx:29`) and spreads props after it, so pass `role={undefined}` (the `FieldError` precedent in `components/form-field.tsx`). Otherwise the banner is announced as an alert on every visit to the tab. Owner and Admin only (Members can't edit, so the banner would explain nothing they can act on). One banner at a time, strictest first:

| `locked` | Title | Description | Action |
|---|---|---|---|
| `hasActiveImport` | Only field labels and field order can change right now | These imports were checked against the current fields, so fields can't be added, removed or changed until they're done. To unlock, finish or discard each draft, let queued and running imports end, and cancel or successfully retry a failed one. | The import list below |
| `hasRecords` only | This dataset has records, so its fields are fixed | You can rename fields, reorder them and add fields that are optional and not unique. Keys, types, the required and unique settings, and removing a field are locked so every stored record stays valid. | none |
| neither | No banner. | | |

**Import list** (import lock only), a `<ul>` inside the Alert under the description, one `<li>` per `locked.activeImports` entry, in API order:

```
1440 px
+--------------------------------------------------------------------------+
| [lock] Only field labels and field order can change right now            |
|        These imports were checked against the current fields, so ...     |
|        To unlock, finish or discard each draft, let queued and ...       |
|        customers-dec.csv        (o) Validated    8 Dec 2026, 14:05       |
|        customers-nov.csv        (x) Failed       2 Dec 2026, 09:12       |
+--------------------------------------------------------------------------+

390 px: each item wraps to two lines
|        customers-dec.csv              |
|        (o) Validated  8 Dec 2026, 14:05 |
```

- **File name:** a text link (`textLink` from `components/public-column.tsx`) with `inline-block max-w-full truncate align-bottom sm:max-w-64` + `title` (`truncate` does nothing on an inline link). Its target depends on the status:

| Status | Link | Why the user goes there |
|---|---|---|
| `VALIDATING`, `VALIDATED` | `/orgs/{orgId}/imports/new?importId={id}` | Resume the draft to start it, or discard it. |
| `PENDING`, `PROCESSING` | `/orgs/{orgId}/imports/{id}` | Watch it finish, or cancel it. |
| `FAILED` | `/orgs/{orgId}/imports/{id}` | Retry it, or cancel it to release the lock. |

- **Status:** `ImportStatusBadge` (labels Validating, Validated, Queued, Processing, Failed, with their icons).
- **Date:** `createdAt`, `formatDateTime`, `text-sm text-muted-foreground tabular-nums whitespace-nowrap`.
- Layout: `flex flex-wrap items-center gap-x-3 gap-y-1` per item, items `gap-2`. Link rows are at least 44 px tall below `md` (`py-3` on the link's line).
- Exactly 5 entries: add a last line `text-sm text-muted-foreground` "Showing the 5 newest. More imports may hold the lock." (the API caps the list).
- `hasActiveImport` true with an empty list (a race between the two reads): show the description only, no list.

The banner is not a live region; it's there on load. When a refetch changes the lock state the banner updates silently, and the save path (below) says what happened.

### Save (Schema tab)

"Save changes" is enabled only when dirty. It sends only what changed:

1. Fields dirty: `PUT /datasets/:id/fields` with the whole list in order (saved rows with `id`, new rows without).
2. Then, name or description dirty: `PATCH /datasets/:id`.

Fields go first because their lock is the likelier failure, so the common failure leaves nothing saved. Success: write the last response into `["dataset", ...]`, make it the new baseline, invalidate `["datasets", orgId]`, `toast.success("Dataset saved")`. Focus stays on "Save changes" (now disabled, `focusableWhenDisabled`).

| Response | Result |
|---|---|
| 409 `SCHEMA_LOCKED` | Refetch the dataset (banner, import list and text cells update). Keep the draft. Alert above the bar with the copy for `details.reason` (below) and an `outline` "Discard field changes" button in the Alert that resets only the fields to the saved list. |
| 400 `VALIDATION_FAILED` with `details.reason` `UNKNOWN_FIELD_ID` | Alert: "Someone else changed these fields while you were editing. Discard your field changes to load the latest version." Same "Discard field changes" button, which refetches first. |
| 400 `VALIDATION_FAILED` with a `details` array | Mapped to rows as on the create page. |
| 409 `NAME_TAKEN` (PATCH) | Name field error, as create. If the PUT already succeeded, the fields are the new baseline and the Alert reads: "The fields were saved. The name wasn't: another dataset already uses it." |
| 404 | The dataset was deleted: invalidate `["datasets", orgId]` and render the not-found page. |
| 403, 429, network | Alert, shell brief copy. After a PUT success and PATCH failure, prefix "The fields were saved. " |

**"Discard field changes"** (in the Alert for the `SCHEMA_LOCKED` and `UNKNOWN_FIELD_ID` rows above): resets the fields to the saved list (after a refetch, for `UNKNOWN_FIELD_ID`) and clears the error, so the Alert unmounts with the button in it. Focus moves to the first field's Label input (`setFocus("fields.0.label")`), and the editor's `role="status"` region says "Field changes discarded." Name and description drafts are untouched.

`SCHEMA_LOCKED` copy, keyed on the `details.reason` code (`SchemaLockCode` in `apps/api/src/datasets/schema-lock.ts`). Never match on `message`.

| `details.reason` | Copy |
|---|---|
| `IMPORT_IN_PROGRESS` | An import started on this dataset while you were editing. Only field labels and field order can change until it's done; the imports holding the lock are listed at the top. |
| `RECORDS_FIELD_DELETE` | This dataset now has records, so fields can't be removed. |
| `RECORDS_FIELD_CHANGE` | This dataset now has records, so a field's key, type, required and unique settings can't change. |
| `RECORDS_NEW_FIELD_RULES` | This dataset now has records, so new fields must be optional and not unique. |
| missing or unknown | The fields can't be changed right now. Discard your field changes to see what's locked. |

A background refetch of `["dataset", ...]` updates `locked` and the baseline but never overwrites the draft (react-hook-form `values` with `resetOptions: { keepDirtyValues: true }`, the settings page precedent).

---

## 4. `/orgs/[orgId]/datasets/[datasetId]` (detail)

**Goal:** see a dataset's fields and contents, and (Owner, Admin) change its schema. **Primary action:** per tab: "Save changes" (Schema, managers), "Import a CSV" only in the Records empty state, none on Templates.

### Layout per breakpoint

In the shell. `mx-auto w-full max-w-7xl`, `gap-6`. Header: `Breadcrumb` ("Datasets" / {name}), `h1` {name} (`wrap-anywhere`), description (`text-sm text-muted-foreground wrap-anywhere`, omitted when null), meta line. No header button. Then stock `Tabs`: Schema, Records, Templates. The tab lives in the URL: `?tab=schema|records|templates` (default `schema`), set with `router.replace(..., { scroll: false })`. Records adds `&page=n`.

| Width | Change |
|---|---|
| 390 | Tab list full width (`w-full`, three equal triggers, `h-11`). Schema: form `max-w-5xl` is full width, field blocks stacked. Records and Templates tables scroll inside their frames. |
| 768 | Tab list `w-fit`. Field blocks use the two-column inner layout. |
| 1440 | Schema form `max-w-5xl` left aligned inside the `max-w-7xl` page. Records table up to `max-w-7xl`, scrolling only when the fields need more. |

### Header wireframe (all tabs)

```
1440 px
|  Datasets / Customers                                                    |
|  Customers                                                               |
|  People who bought from us                                               |
|  6 fields, 40,000 records. Updated 8 Dec 2026.                           |
|                                                                          |
|  [ Schema ][ Records ][ Templates ]                                      |
```

Meta line copy: "{fieldCount} fields, {recordCount} records. Updated {date}." (`text-sm text-muted-foreground tabular-nums`; "1 field", "1 record" singular; numbers via `Intl.NumberFormat`).

### Schema tab, Owner or Admin

```
1440 px, records lock
|  [lock] This dataset has records, so its fields are fixed                 |
|         You can rename fields, reorder them and add fields that are       |
|         optional and not unique. Keys, types, the required and unique ... |
|  +-------------------------------------------+                            |
|  | Details                                   |  max-w-2xl                 |
|  | Name         [Customers                 ] |                            |
|  | Description  [People who bought from us ] |                            |
|  +-------------------------------------------+                            |
|  +---------------------------------------------------------------+        |
|  | Fields                                                        |        |
|  |  #  Label               Key            Type    Required Unique |       |
|  |  1  [Email address  ]   email_address  Email   Yes      Yes  [^][v]   |
|  |  2  [Full name      ]   full_name      Text    Yes      No   [^][v]   |
|  |  3  [Plan tier      ]   [plan_tier  ]  [Text v] No      No   [^][v][del] |  new row
|  | (key help)                                                     |       |
|  | [+ Add field]  New fields must be optional and not unique, ... |       |
|  +---------------------------------------------------------------+        |
|  -------------------------------------------------------------------------|
|  Unsaved changes                     [Discard changes] [Save changes]     |  sticky
|                                                                           |
|  +---------------------------------------------------------------+        |
|  | Delete dataset                                                |        |
|  | Deletes Customers with its 40,000 records, mapping templates  |        |
|  | and import history. This can't be undone.                     |        |
|  |                                            [Delete dataset]   |        |  outline
|  +---------------------------------------------------------------+        |
```

390: the same cards full width, field rows as blocks (section 3), action bar "Discard changes" and "Save changes" side by side `h-11`, the Delete card below with a full-width button.

- The form (banner, Details card, Fields card, bar) and the Delete card are siblings; the Delete card is outside the `<form>`.
- Details card (`max-w-2xl`): Name (`FormField`, same rules and copy as create) and Description (`Textarea`, same help).
- "Discard changes" is enabled only when dirty and opens the Discard dialog; confirming resets the whole form to the saved dataset. Focus returns to "Discard changes", which stays focusable while disabled (section 0, interaction states).

### Schema tab, Member

No form, no banner, no Delete card. A read-only `SchemaTable` in `TableFrame scrollLabel="Fields table"`: columns "#", Label (`font-medium`), Key, Type (type label), Required ("Yes"/"No"), Unique ("Yes"/"No"). `<caption className="sr-only">Fields in {name}</caption>`.

### Delete dataset (Owner, Admin)

Card at the bottom of the Schema tab, settings "Leave organization" precedent: title "Delete dataset", body, `outline` "Delete dataset" (right aligned at `md`+, full width `h-11` below). `destructive` appears only inside the confirm.

`ConfirmDialog`:
- Title: "Delete {name}?"
- Description: "This permanently deletes {records}, every field, the mapping templates and all imports into this dataset, including their error reports and uploaded files. This can't be undone." `{records}` is "1 record" or "{n} records" with `n` through `Intl.NumberFormat` ("40,000 records"). With 0 records the clause goes: "This permanently deletes every field, the mapping templates and ...".
- Buttons: "Cancel" and `destructive` "Delete dataset", busy "Deleting...".
- Success: `toast.success("{name} deleted")`, remove `["dataset", ...]`, invalidate `["datasets", orgId]`, `router.replace("/orgs/{orgId}/datasets")`. Unsaved Schema edits are dropped without a second prompt (deleting is the stronger intent). Focus: the default, accepted. The dialog's trigger unmounts with the page, so focus returns to the document. Next's route announcer reads the list page's `<title>`, and sonner's toast announces the deletion; no extra focus code.
- Errors (in the dialog, `confirmDisabled` after 409 or 403):

| Response | Copy |
|---|---|
| 409 `DATASET_BUSY` | An import into this dataset is being validated, queued or running. The imports holding the dataset are listed at the top of the Schema tab. Wait for them to finish or cancel them, then try again. (Plain text: `ConfirmDialog.error` is a string. Also refetch `["dataset", ...]`, so the banner's import list is current when the dialog closes.) |
| 404 | This dataset was already deleted. (Closing the dialog goes to the list.) |
| 403 | Shell brief 403 copy; invalidate `["org", orgId]`. |
| 429, network | Shell brief section 0 copy. |

The UI can't tell beforehand whether delete will be blocked: `hasActiveImport` also covers `VALIDATED` and `FAILED`, which don't block deletion. So the button is never disabled; the 409 is the answer.

### Records tab

```
1440 px
|  +----------------------------------------------------------------------+  |
|  | Email address    Full name  Signed up    Active    Spend  Imported    |  |
|  | ana@example.com  Ana Ruiz   8 Dec 2026   True    1,250.5  9 Dec, 14:05|  |
|  | bob@example.com  Bob Li                  False         3  9 Dec, 14:05|  |
|  +----------------------------------------------------------------------+  |
|  40,000 records, page 2 of 200                     [< Previous][Next >]   |
|  Showing the newest 10,000 records.                                       |

390 px
| +--------------------------------> |  the frame scrolls, the page doesn't
| | Email address     Full name  ... |
| | ana@example.com   Ana Ruiz   ... |
| +--------------------------------> |
| Page 2 of 200            [<] [>]   |
```

- `RecordsTable` in `TableFrame scrollLabel="Records table"` (no focusable cells, so the frame itself takes focus and scrolls with the arrow keys at 390). `<caption className="sr-only">Records in {name}, page {n} of {pages}</caption>`.
- Columns: one per field in schema order, header = label (`whitespace-nowrap`, `truncate` + `title`, `max-w-64`), then **Imported** (`createdAt`, `formatDateTime`, `whitespace-nowrap tabular-nums`). Field cells `min-w-32 max-w-64`, rendered per the `fieldTypes` map (section 0). NUMBER headers and cells right aligned.
- The page itself never scrolls sideways: the frame is `overflow-x-auto` inside a `min-w-0` tab panel (check that the flex parent has `min-w-0`, or the table widens the page).
- Pagination: `TablePagination` with `noun="records"`. `pages = min(ceil(dataset.recordCount / 50), 200)`, from the dataset query, so the page can be clamped before the records request runs. (`total` in the records response is the same number, used once it arrives.) Text "{total} records, page {n} of {pages}" (below `sm`: "Page {n} of {pages}"). When `total > 10000`, a second line `text-sm text-muted-foreground`: "Showing the newest 10,000 records." Page in the URL; an invalid or out-of-range `page` is replaced with the nearest valid one (`router.replace`) before fetching, so the 400 never fires.
- `placeholderData: keepPreviousData`; changing page keeps the rows dimmed (`opacity-60`, `aria-busy`) and moves focus to the table frame (through `TableFrame`'s new `ref`), so the next arrow press scrolls the new page.

### Templates tab

```
1440 px
|  Saved column mappings for this dataset. Save one from the Map and        |
|  transform step of an import.                                             |
|  +----------------------------------------------------------------------+ |
|  | Name                       Fields mapped     Created                  | |
|  | Monthly CRM export                   6       8 Dec 2026           ... | |
|  | Shopify customers                    4       9 Dec 2026           ... | |
|  +----------------------------------------------------------------------+ |
```

- Description line above the table, as shown.
- `TemplatesTable` in `TableFrame` (rows have action buttons, no `scrollLabel`). `<caption className="sr-only">Mapping templates for {name}</caption>`. API order (name ascending).
- Columns: Name (`font-medium`, `truncate` + `title`, `min-w-48`; not a link, there's no template page), Fields mapped (count of `config.mappings` with a non-null `sourceColumn`, `text-right tabular-nums`), Created (`formatDate`), actions (`ghost` `MoreHorizontal`, `size-11 md:size-8`, `aria-label="Actions for template {name}"`, one item "Delete template", `DropdownMenuItem variant="destructive"`, `Trash2` icon). Every role.
- Delete confirm (`ConfirmDialog`): "Delete the template {name}?" / "Imports that already used it keep their mappings. This can't be undone." / "Cancel" and `destructive` "Delete template", busy "Deleting...". Success: refetch templates, `toast.success("Template deleted")`, focus returns to the Templates tab panel (the row is gone). 404 in the dialog: "This template was already deleted." then refetch. Network: shell brief copy.

### States

| View | Loading | Error | Empty |
|---|---|---|---|
| Header | Breadcrumb, then `Skeleton h-8 w-64` for the `h1`, `h-4 w-80 max-w-full` for the meta line. Tabs render at once. | `LoadError title="Couldn't load this dataset"` replaces header and tabs (the `h1` stays as "Dataset"). 404: the not-found page. | n/a |
| Schema (manager) | `FieldSkeleton` for Name and Description, three field rows of `Skeleton` bars, no bar buttons. `aria-busy` on the form. | Covered by the header error (same query). | n/a (at least one field) |
| Schema (member) | `SkeletonRows rows={5} columns={6}` | as above | n/a |
| Records | Real header from the dataset's fields, `SkeletonRows rows={5}` with one column per field plus Imported. Pagination hidden. | `LoadError title="Couldn't load records"` in the panel. | Stock `Empty`, icon `Rows3`: "No records yet" / "Records appear here after an import into this dataset finishes." / `default` "Import a CSV", a link to `/orgs/{orgId}/imports/new?datasetId={id}`. Every role (all roles run imports). |
| Templates | `SkeletonRows rows={3} columns={4}` | `LoadError title="Couldn't load templates"` | Stock `Empty`, icon `BookmarkPlus`: "No templates yet" / "Save a mapping during an import to reuse it next time." / no action. |
| Refetch (any table) | Rows kept, `opacity-60`, `aria-busy` | | |
| Saving | "Saving..." with spinner; inputs stay editable; reorder buttons stay enabled. | Section 3 table. | |

### Content

| Item | Copy |
|---|---|
| Breadcrumb | Datasets / {name} |
| Tabs | Schema; Records; Templates |
| Meta line | {n} fields, {n} records. Updated {date}. |
| Cards | Details; Fields; Delete dataset |
| Delete card body | Deletes {name} with its {records}, mapping templates and import history. This can't be undone. (`{records}` as in the dialog: "1 record", "40,000 records"; with 0 records: "Deletes {name} with its mapping templates and import history. ...") |
| Bar | Unsaved changes; Discard changes; Save changes (busy "Saving...") |
| Records column | Imported |
| Records cap note | Showing the newest 10,000 records. |
| Templates description | Saved column mappings for this dataset. Save one from the Map and transform step of an import. |
| Templates columns | Name, Fields mapped, Created |
| Toasts | Dataset saved; {name} deleted; Template deleted |
| `<title>` | {name} - {orgName} - DataBridge |

### Accessibility

- Focus order: shell, breadcrumb link, tab list (one stop; arrows move between tabs, Enter or Space activates; stock Base UI, `activateOnFocus` left off so arrowing past Records doesn't fetch it), then the active panel. Schema (manager): the banner's import links (if any), Name, Description, field rows, "Add field", bar buttons, "Delete dataset". Records: the table frame, then pagination. Templates: row action buttons.
- Tab triggers are 44 px tall below `md`.
- Lock banner text is `foreground` / `muted-foreground` on `card`; locked properties are full-contrast text, never dimmed.
- Field rows are a `role="group"` `div` inside each plain `<li>`, named "Field {n}"; each control keeps its own label at every width (section 3).
- After a template delete, focus goes to the Templates tab panel. After a dataset delete, focus takes the default after navigation (section 4, delete). Dialogs focus Cancel first and trap focus (`ConfirmDialog`).
- Reduced motion: only stock tab, dialog and menu transitions and the spinner; the global rule turns them off.

---

## 5. Accessibility, cross-screen checks

- **Contrast:** only design-system section 2 pairs. Body text `foreground` on `background`/`card` 19.8:1; muted text and help 5.28:1 or better; banner (default `Alert`) the same pairs; destructive Alerts (installed: `bg-card` with `text-destructive`, description `text-destructive/90`) measure 5.38:1 for the description on `card`, and the full-strength title is higher. Locked properties are text at full contrast instead of 50% disabled controls. Disabled icon buttons (move at the ends, Add field) carry no text that must be read, and the Add field reason sits next to it at full contrast.
- **Focus visible:** stock ring (3.41:1) everywhere, including the focusable records frame and the disabled-but-focusable Save button (design-system section 15 ring rule).
- **Labels:** every input, select and checkbox has a label at every width. Icon-only controls: "Move {label} up", "Move {label} down", "Remove {label}", "Actions for template {name}", pagination below `sm` ("Previous page", "Next page").
- **Touch targets:** below `md`, field action buttons `size-11`, tab triggers `h-11`, bar buttons `h-11`, checkboxes sit in a 44 px tall `label` row, table rows `py-3`.
- **No drag:** reorder is buttons only (WCAG 2.5.7).
- **Announcements:** field move, remove and "Field changes discarded" via the editor's `role="status"`; form errors, nested row errors included, via `useInvalidSubmitStatus().announce` (section 3); server error Alerts `role="alert"`; the lock banner is not announced (`role={undefined}`); success via sonner.

## 6. Checks

| Check | Result |
|---|---|
| Every token is in `design-system.md` or listed as new | Pass. No new tokens. New: `fieldTypes` map (section 6), two section 15 exceptions (form width, `scroll-padding-block` rule). |
| Every interactive element has hover, focus-visible, disabled and loading | Pass: shell brief section 0 table plus section 0 here (checkbox, textarea, tabs, move, remove, add, save). |
| Every data view has empty, loading and error | Pass: list, create (org loading, member state), header, schema (manager and member), records, templates. Schema can't be empty (at least one field). |
| 390 px: no horizontal page scroll; primary visible without scrolling | Pass. Field rows stack into 358 px blocks; records, list, templates and member schema tables scroll inside `TableFrame` only. "Create dataset" (list) sits under the header; "Create dataset" and "Save changes" (forms) are in the sticky bar; "Import a CSV" is the Records empty state itself. |
| Reorder without drag, keyboard accessible | Pass (section 3). |
| No em dashes in the brief or copy | Pass |

## 7. Open questions

None. The main session ruled on every earlier question (2026-12-15), and the rulings are folded into the sections above:

- Lock holders come from `locked.activeImports` (section 3, lock banner). Lock and stale-field errors map on `details.reason` codes (section 3, save).
- Field keys are frozen once a dataset has records, as the API enforces (section 3, locks).
- Template delete stays open to every role (section 0, permissions).
- The 10,000-record and 200-item caps stay, with their UI notes (sections 1 and 4).
- "Save changes" stays two requests, with partial-success copy (section 3, save).
- `?datasetId=` and `?importId=` on `/imports/new` are a contract with the imports pages (section 0, URL contract). `/imports?datasetId=` is also agreed, but no link in this brief uses it.
- The unsaved-changes guard keeps its known gaps as a `ponytail:` shortcut (section 0).
