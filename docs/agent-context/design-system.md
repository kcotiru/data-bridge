# DataBridge design system

Source: design spec `docs/superpowers/specs/2026-12-08-databridge-mvp-design.md` (sections 1, 10, 13) and the brief's "Design Direction".

Direction: stock shadcn/ui on Tailwind v4 CSS variables, neutral base color, light theme. A neutral B2B dashboard with subtle borders. No gradients, no decorative animation, no custom visual design. The only visual opinions are the status tones and four token changes that make the stock theme pass WCAG AA. When this file is silent, use the stock shadcn component as it ships.

## 1. Setup

- `pnpm dlx shadcn@latest init` in `apps/web` with base color **neutral** and CSS variables on. It writes the stock tokens into `app/globals.css`. Do not retype them; apply only the overrides in section 2.
- Icons: `lucide-react` (ships with shadcn). Decorative icons get `aria-hidden="true"`.
- Fonts: Geist Sans and Geist Mono through `next/font` (`create-next-app` default), exposed as `--font-sans` and `--font-mono`.
- Breakpoints: Tailwind defaults (`sm` 640, `md` 768, `lg` 1024, `xl` 1280). The shell changes at `md`, matching shadcn's `useIsMobile` (`< 768`).

## 2. Color tokens

### Overrides and additions (the only edits to `globals.css`)

```css
:root {
  /* Changed from stock, for AA (see section 2 checks) */
  --muted-foreground: oklch(0.52 0 0);        /* stock 0.556 fails 4.5:1 on --muted (tabs, badges) */
  --destructive: oklch(0.53 0.22 27.3);       /* stock 0.577 fails 4.5:1 as text on its own 10% tint */
  --ring: oklch(0.205 0 0);                   /* stock 0.708 at /50 is 1.5:1; this is 3.4:1 */
  --sidebar-ring: oklch(0.205 0 0);

  /* Added: status tones (text and fills; tints are made with /10 and /30) */
  --success: oklch(0.5 0.12 155);
  --warning: oklch(0.52 0.12 65);
  --info: oklch(0.5 0.15 255);
}

.dark {
  --ring: oklch(0.922 0 0);                   /* stock 0.556 at /50 is 1.9:1; this is 4.4:1 */
  --sidebar-ring: oklch(0.922 0 0);
  --success: oklch(0.77 0.15 155);
  --warning: oklch(0.8 0.14 80);
  --info: oklch(0.74 0.13 250);
}

@theme inline {
  --color-success: var(--success);
  --color-warning: var(--warning);
  --color-info: var(--info);
}

@media (prefers-reduced-motion: reduce) {
  *, ::before, ::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}
```

There are no `-foreground` pairs for the status tones because they are never used as solid backgrounds behind text. Use them as text, icon and chart fill colors, and as `/10` (background) and `/30` (border) tints.

### Stock neutral theme (reference; `init` writes it)

If `init` writes slightly different stock values, keep init's values and still apply the overrides above.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--background` | `oklch(1 0 0)` | `oklch(0.145 0 0)` | page |
| `--foreground` | `oklch(0.145 0 0)` | `oklch(0.985 0 0)` | body text |
| `--card` / `--popover` | `oklch(1 0 0)` | `oklch(0.205 0 0)` | cards, menus, dialogs |
| `--primary` | `oklch(0.205 0 0)` | `oklch(0.922 0 0)` | primary button, progress bar, current step |
| `--primary-foreground` | `oklch(0.985 0 0)` | `oklch(0.205 0 0)` | text on primary |
| `--secondary` / `--muted` / `--accent` | `oklch(0.97 0 0)` | `oklch(0.269 0 0)` | hover fills, tab list, neutral badge |
| `--muted-foreground` | `oklch(0.52 0 0)` (override) | `oklch(0.708 0 0)` | secondary text, descriptions, meta |
| `--destructive` | `oklch(0.53 0.22 27.3)` (override) | `oklch(0.704 0.191 22.216)` | errors, FAILED, delete |
| `--border` / `--input` | `oklch(0.922 0 0)` | `oklch(1 0 0 / 10%)` and `/ 15%` | all borders, input outlines |
| `--ring` | `oklch(0.205 0 0)` (override) | `oklch(0.922 0 0)` (override) | focus ring |
| `--sidebar` | `oklch(0.985 0 0)` | `oklch(0.205 0 0)` | sidebar surface |
| `--sidebar-accent` | `oklch(0.97 0 0)` | `oklch(0.269 0 0)` | active and hovered nav item |
| `--sidebar-border` | `oklch(0.922 0 0)` | `oklch(1 0 0 / 10%)` | sidebar edge |
| `--chart-1..5` | stock | stock | unused; the activity chart uses status tones (section 8) |

Neutral palette in use (light): `0.985` sidebar, `0.97` muted fills, `0.922` borders, `0.52` secondary text, `0.205` primary, `0.145` text. Dark mirrors it with `0.145` page, `0.205` cards, `0.269` fills, `0.708` secondary text, `0.985` text.

Dark mode: tokens are defined so a theme toggle is cheap later. The MVP ships light only (no toggle).

### Contrast checks (computed from the oklch values)

| Pair | Light | Dark |
|---|---|---|
| `foreground` on `background` | 19.8 | 19.0 |
| `muted-foreground` on `background` / `muted` / `sidebar` or `card` | 5.51 / 5.05 / 5.28 | 7.63 / 5.83 / 6.91 |
| `primary-foreground` on `primary` | 17.9 | 14.2 |
| White on `destructive` button (dark: `destructive/60`) | 5.85 | 6.48 |
| `success` text on `success/10` | 4.91 | 8.81 |
| `warning` text on `warning/10` | 4.94 | 9.04 |
| `info` text on `info/10` | 5.25 | 7.60 |
| `destructive` text on `destructive/10` | 4.87 | 6.19 |
| Status fills against `background` (chart bars, icons, 3:1 needed) | 5.66 to 6.07 | 6.84 to 10.45 |
| `ring/50` focus ring on `background` / `muted` (3:1 needed) | 3.41 / 3.34 | 4.45 / 4.13 |

All pass AA. Do not place status-tone text on `muted` row-hover or other tinted surfaces beyond the badge tint.

## 3. Radius, shadow, borders

- `--radius: 0.625rem` (stock). Derived stock steps: `rounded-sm` 6 px, `rounded-md` 8 px, `rounded-lg` 10 px (the installed base-nova button; table container, dialogs), `rounded-xl` 14 px (cards). Components not yet installed keep whatever radius their installed version ships with.
- Shadows: stock only. `shadow-xs` on inputs and outline buttons, `shadow-sm` on cards, the stock shadows on popovers, menus, dialogs and sheets. Add no other shadows; separate surfaces with `border` instead.
- Borders: 1 px `border-border` everywhere. No colored borders except status badges (`/30`) and invalid inputs (stock `aria-invalid` styles).

## 4. Typography

One family (Geist Sans). Geist Mono only for raw CSV content: cell values in the error list and preview, original file headers. Sentence case for every label, heading and button. No all-caps.

| Role | Classes | Size / line height |
|---|---|---|
| Page title (`h1`, one per page) | `text-2xl font-semibold tracking-tight` | 24 / 32 |
| Section title (`h2`) | `text-lg font-semibold` | 18 / 28 |
| Card title | stock `CardTitle` | 16 |
| Body, tables, forms, buttons | `text-sm` | 14 / 20 |
| Description, help text | `text-sm text-muted-foreground` | 14 / 20 |
| Meta (timestamps, chart ticks only) | `text-xs text-muted-foreground` | 12 / 16 |
| Stat figure | `text-3xl font-semibold tabular-nums` | 30 / 36 |
| Raw CSV values | `font-mono text-sm` | 14 / 20 |

- All counts, row numbers, sizes and dates: `tabular-nums`. Numbers use `Intl.NumberFormat` ("40,000"); dates use `Intl.DateTimeFormat` with `dateStyle: "medium", timeStyle: "short"` ("8 Dec 2026, 14:05").
- Inputs keep stock `text-base md:text-sm` (16 px on mobile prevents iOS zoom).
- Long names (files, datasets, orgs): `truncate` with a `title` attribute carrying the full text.

## 5. Spacing and layout

Tailwind's 4 px scale. Use only these steps:

| Step | px | Use |
|---|---|---|
| `1` | 4 | icon to text inside badges |
| `2` | 8 | gaps inside control groups, filter controls, button icon gap |
| `3` | 12 | label to control, list item gaps |
| `4` | 16 | page padding below `md`, gap between cards in a grid |
| `6` | 24 | page padding at `md`+, gap between page sections, stock card padding |
| `8` | 32 | empty state padding |

Content width inside the shell: list and dashboard pages `mx-auto w-full max-w-7xl`; forms and settings `max-w-2xl`; the import wizard `max-w-5xl` (the mapping table needs width). Page wrapper: `p-4 md:p-6`, sections stacked with `gap-6`.

Page header pattern: `h1` plus optional one-line description on the left, the page's single primary `Button` on the right (`flex flex-wrap items-start justify-between gap-4`; below `sm` the button wraps under the title). Detail pages put a stock `Breadcrumb` above the `h1` (`Imports / customers-dec.csv`).

## 6. Base components (stock shadcn)

| Need | Component | Notes |
|---|---|---|
| App frame | `sidebar` | `collapsible="icon"` on desktop, renders as a `Sheet` below 768 px (stock) |
| Actions | `button` | `default` = the one primary action per view; `outline` for secondary; `ghost` for icon and toolbar buttons; `destructive` only inside a confirm dialog |
| Status, error types, roles | `badge` | statuses through `ImportStatusBadge` (section 7) |
| Panels, stat tiles | `card` | |
| Tables | `table` | section 9 |
| Filters | `select`, `input type="date"` | native date inputs, no calendar popover |
| Forms | `field` (or `form` if the installed registry still ships it), `input`, `select`, `checkbox`, `switch`, `textarea`, `label` | react-hook-form + zod |
| Org selector, user menu, row actions | `dropdown-menu`, `avatar` | |
| Dialogs | `dialog`; `alert-dialog` for destructive confirms | |
| Dataset detail sections | `tabs` | schema, records, templates |
| Progress | `progress` | section 10 |
| Loading | `skeleton` | |
| Inline errors and notices | `alert` (`destructive` variant for errors) | |
| Confirmations | `sonner` | success toasts only; errors that need action stay inline |
| Empty states | `empty` (or the pattern in section 11 if the registry lacks it) | |
| Collapsed nav labels | `tooltip` | stock `tooltip` prop on `SidebarMenuButton` |
| Dashboard chart | `chart` (Recharts) | section 8 |
| Navigation trail | `breadcrumb` | detail pages |

The composed pieces are all built from stock parts:

| Pattern | Where | What it is |
|---|---|---|
| `ImportStatusBadge` | section 7 | Import status to label, tone and icon |
| Wizard `Stepper` | section 12 | Import wizard steps |
| `roles` map | `lib/roles.ts` | Per role (`OWNER`, `ADMIN`, `MEMBER`): label (Owner, Admin, Member), article (an, an, a) and one-line description. The single source for role copy in badges, selects, the invite dialog, the invite page and toasts. Brief: `briefs/shell-auth-org.md` section 0. |
| `RoleBadge` | members and invitations | `Badge variant="outline"` with the role label from the `roles` map. Neutral, no tone. |
| Invitation status tones | invitations table | `PENDING`: "Pending", info tone, `Hourglass`. `EXPIRED`: "Expired", neutral tone, `CalendarX`. Rendered like `ImportStatusBadge` with the section 7 tone classes, icon and label. |
| `fieldTypes` map | `lib/field-types.ts` | Per field type (`STRING`, `NUMBER`, `EMAIL`, `DATE`, `BOOLEAN`): label (Text, Number, Email, Date, True/false) and how a record value renders. The single source for the field editor, the schema table, the records table and the import wizard's field lists. Brief: `briefs/datasets.md` section 0. |

## 7. Import status

One map in `ImportStatusBadge` is the single source for label, tone and icon. The status filter, badges, dashboard and chart all read from it. Status is never color alone: every badge shows an icon and a text label.

| Status | Label | Tone | Icon (lucide) | Where it appears |
|---|---|---|---|---|
| `DRAFT` | Draft | neutral | `FilePen` | wizard only |
| `VALIDATING` | Validating | info | `LoaderCircle` (spins) | wizard only |
| `VALIDATED` | Validated | info | `ListChecks` | wizard only |
| `PENDING` | Queued | neutral | `Clock` | history, detail, dashboard |
| `PROCESSING` | Processing | info | `LoaderCircle` (spins) | history, detail, dashboard |
| `COMPLETED` | Completed | success | `CircleCheck` | history, detail, dashboard |
| `COMPLETED_WITH_ERRORS` | Completed with errors | warning | `TriangleAlert` | history, detail, dashboard |
| `FAILED` | Failed | destructive | `CircleX` | history, detail, dashboard |
| `CANCELLED` | Cancelled | neutral | `Ban` | history, detail, dashboard |

Tone classes on `<Badge variant="outline">` (icon `size-3.5`, `gap-1`):

| Tone | Classes |
|---|---|
| neutral | `bg-muted text-muted-foreground` |
| info | `border-info/30 bg-info/10 text-info` |
| success | `border-success/30 bg-success/10 text-success` |
| warning | `border-warning/30 bg-warning/10 text-warning` |
| destructive | `border-destructive/30 bg-destructive/10 text-destructive` |

The spinning icon uses `animate-spin`; the global reduced-motion rule freezes it and the label still carries the state.

Row error types (error breakdown and error list, shown as neutral outline badges):

| Code | Label |
|---|---|
| `REQUIRED_MISSING` | Required value missing |
| `INVALID_EMAIL` | Invalid email |
| `INVALID_NUMBER` | Invalid number |
| `INVALID_DATE` | Invalid date |
| `INVALID_BOOLEAN` | Invalid true/false value |
| `TYPE_MISMATCH` | Wrong type |
| `DUPLICATE_IN_FILE` | Duplicate in file |
| `UNIQUE_VIOLATION` | Already exists in dataset |
| `MALFORMED_ROW` | Malformed row |

## 8. Dashboard activity chart

Stacked `BarChart` inside `ChartContainer`, imports per day for the last 30 days. Series colors come from the status tones so the chart matches the badges:

```ts
const chartConfig = {
  completed:           { label: "Completed",             color: "var(--success)" },
  completedWithErrors: { label: "Completed with errors", color: "var(--warning)" },
  failed:              { label: "Failed",                color: "var(--destructive)" },
  cancelled:           { label: "Cancelled",             color: "var(--muted-foreground)" },
  inProgress:          { label: "Queued or processing",  color: "var(--info)" },
} satisfies ChartConfig;
```

- Stack order bottom to top as listed. Each `Bar` gets `stroke="var(--background)" strokeWidth={1}` so adjacent segments stay distinct without relying on hue.
- Legend always visible (labels identify series without color): a plain list beside the chart, so it renders before the lazy plot; `ChartTooltip` shows date plus every non-zero series with its label and count.
- `accessibilityLayer={false}` on `BarChart`, and the plot wrapped in `<div role="img">` named by the summary sentence (the daily numbers table gives keyboard users the same data). Wrap in `<figure>` with a visible `CardTitle` "Imports per day" and `CardDescription` "Last 30 days, by UTC date". Summary: "{total} imports in the last 30 days: {n} completed, {n} completed with errors, {n} failed, {n} cancelled, {n} in progress."
- Height `h-64` below `md`, `h-72` above. X axis ticks `text-xs`, formatted "8 Dec", `interval="preserveStartEnd"`; Y axis `allowDecimals={false}`. No gradients, no grid lines except stock horizontal `CartesianGrid vertical={false}`.
- No animation on load (`isAnimationActive={false}`).
- Load the plot with `next/dynamic` (`ssr: false`) behind a `Skeleton` of its exact height, so Recharts stays out of the route's initial JS.

Stat tiles above the chart (six `Card`s: Total imports, Completed, Completed with errors, Failed, Processing, Records processed): `CardDescription` label with the tone icon, `CardTitle` figure in stat style. Figures stay in `foreground`; only the icon is tinted. Grid: `grid-cols-2` at 390, `lg:grid-cols-3`, `xl:grid-cols-6`.

## 9. App shell

`SidebarProvider` > `AppSidebar` + `SidebarInset` (top bar + `<main id="content">`).

- **Sidebar** (stock width 16 rem, `collapsible="icon"`, state persisted by the stock cookie): header with product name "DataBridge" and an `ArrowRightLeft` icon; one nav group with Dashboard (`LayoutDashboard`), Datasets (`Database`), Imports (`FileUp`), Members (`Users`), Settings (`Settings`). Active item: `isActive` plus `aria-current="page"`. Collapsed items show their label in a tooltip. No footer.
- **Top bar**: `sticky top-0 z-10 h-14 border-b bg-background flex items-center gap-2 px-4`. Left: `SidebarTrigger`, vertical `Separator`, org selector. Right: user menu.
- **Org selector**: `DropdownMenu` on a `ghost` button showing `Building2`, org name (`truncate max-w-48 md:max-w-64`) and `ChevronsUpDown`. Menu label "Organizations"; one item per membership with the role as muted text and a `Check` on the current org. Selecting navigates to `/orgs/[orgId]/dashboard`.
- **User menu**: `ghost` icon button with `Avatar` initials, `aria-label="Account menu"`. Menu: name and email (label), Profile, Log out.
- **Skip link**: first focusable element, "Skip to content", `sr-only focus:not-sr-only`, targets `#content`.
- **Below 768 px**: the sidebar is a left `Sheet` opened by `SidebarTrigger`; tapping a nav link closes it (`setOpenMobile(false)`). Top bar icon buttons get a 44 px hit area (`size-11 md:size-9`).
- Role-gated actions (RBAC, spec section 8) are hidden, not disabled (one exception, section 15). Every member sees all five nav items.

```
1440 px
+----------------+--------------------------------------------------------------+
| <> DataBridge  | [=] | [#] Acme Corp v                                  (AB)  |
|                +--------------------------------------------------------------+
| > Dashboard    |  Imports                                       [New import]  |
|   Datasets     |  Every confirmed import in this organization.                |
|   Imports      |                                                              |
|   Members      |  Status [All v] Dataset [All v] From [____] To [____] Clear  |
|   Settings     |  +--------------------------------------------------------+  |
|                |  | File          Dataset   Status       Rows  ...         |  |
|                |  +--------------------------------------------------------+  |
|                |  132 imports, page 2 of 7              [< Previous][Next >] |
+----------------+--------------------------------------------------------------+

390 px (sidebar is a sheet)
+------------------------------------+
| [=] | [#] Acme Corp v        (AB)  |
+------------------------------------+
| Imports                            |
| Every confirmed import in this ... |
| [New import]                       |
|                                    |
| Status        Dataset              |
| [All     v]   [All          v]     |
| From          To                   |
| [________]    [________]           |
| [Clear filters]                    |
| +--------------------------------> |  table scrolls horizontally
| | File        Dataset   Status ... |
| +--------------------------------> |
| Page 2 of 7       [<] [>]          |
+------------------------------------+
```

At 768 to 1023 px the sidebar stays expanded by default; the user can collapse it to icons and the choice persists.

## 10. Data tables

- Container: stock `Table` (it wraps itself in `overflow-x-auto`) inside `rounded-lg border`. No card around it. Add an `sr-only` `<caption>` naming the table.
- Horizontal scroll below the content width: never hide columns; set `min-w-[...]` on wide columns and `whitespace-nowrap` on numbers, dates and badges. If a table has no focusable cell content, give the scroll wrapper `tabIndex={0}` and an `aria-label` so keyboard users can scroll it.
- Numeric columns (rows, imported, failed, counts): header and cells `text-right tabular-nums`.
- Primary column (file name, dataset name) is a `Link`, `font-medium`, truncated with `title`. Rows are not click targets themselves. Below `md`, cells use `py-3` so rows are at least 44 px tall.
- Row actions, where they exist: `ghost` icon button with `MoreHorizontal`, `aria-label="Actions for {name}"`, opening a `DropdownMenu`.
- **Filters** (above the table): `grid grid-cols-2 gap-2` below `sm`, `flex flex-wrap items-end gap-2` above, each control `sm:w-44`. Every control has a visible `Label` ("Status", "Dataset", "From", "To"). Selects show "All statuses" / "All datasets" when empty. Dates are native `<input type="date">`. A `ghost` "Clear filters" button appears only when a filter is set. Filters live in URL search params; changing one resets to page 1.
- **Pagination** (below the table): `<nav aria-label="Pagination">`, `flex items-center justify-between`. Left: "{total} imports, page {n} of {pages}" (`text-sm text-muted-foreground`; below `sm` only "Page {n} of {pages}"). Right: `outline` buttons "Previous" and "Next" with chevrons (icon only below `sm`, with `aria-label`, `size-11`). Disabled at the ends. Page lives in the URL.

## 11. Import progress display

Used on `/imports/[id]` (and, without actions, for the validation step of the wizard). TanStack Query polls every 2 s until the status is terminal.

```
+-------------------------------------------------------------------+
| [o Processing]                          [Cancel import]           |
| [==============>                                         ]        |
| 12,500 of 40,000 rows processed (31%)                             |
|                                                                   |
| Processed        Imported         Failed                          |
| 12,500           12,380           120                             |
|                                                                   |
| Importing in batches. You can leave this page; it keeps running.  |
+-------------------------------------------------------------------+
```

- `Card`: header row with `ImportStatusBadge` and the actions; stock `Progress` (`h-2`, `primary` fill, value `processedRows / rowCount * 100`, `aria-label="Import progress"` and `getValueLabel` returning the text line). The bar stays neutral; the badge carries the status color.
- Text line under the bar: "{processed} of {rowCount} rows processed ({pct}%)", `text-sm tabular-nums`.
- Counts: `<dl class="grid grid-cols-3 gap-4">`, label `text-sm text-muted-foreground`, value `text-2xl font-semibold tabular-nums`. Processed, Imported (`successCount`), Failed (`failedCount`).
- Status line, per status:
  - PENDING: "Waiting in the queue."
  - PROCESSING: "Importing in batches. You can leave this page; it keeps running."
  - COMPLETED: "All {n} valid rows were imported."
  - COMPLETED_WITH_ERRORS: "{n} rows could not be imported. Download them, fix the values and import them again."
  - FAILED: `Alert variant="destructive"`, title "Import failed", body = `lastError`, then "Rows already imported are kept. Retrying continues from row {checkpointRow + 1}."
  - CANCELLED: "Import cancelled. {successCount} rows imported before it stopped are kept."
- Actions: PENDING or PROCESSING: `outline` "Cancel import", confirmed in an `AlertDialog` ("Cancel this import?", "Rows already imported stay in the dataset. Processing stops at the end of the current batch.", buttons "Keep importing" and `destructive` "Cancel import"). FAILED: `default` "Retry import". Terminal with `failedCount > 0`: `outline` "Download failed rows" with `Download` icon. While a request is in flight the button shows a spinner and is disabled.
- Announcements: a visually hidden `aria-live="polite"` region announces only status changes ("Import completed with errors"), never each progress tick.
- Poll failure: keep the last data and show `text-sm text-muted-foreground` with `TriangleAlert`: "Can't reach the server. Showing the update from {time}. Retrying."
- Timings (`dl` below the card): Created, Queued, Started, Finished, Duration.

## 12. Wizard stepper

`<ol aria-label="Import steps">` with six items: Dataset, Upload, Preview, Map and transform, Validate, Review and confirm. This content is a real sequence, so items are numbered.

- `md`+: horizontal row. Each item has a `size-6 rounded-full border` number circle and a `text-sm` label. Current: circle `bg-primary text-primary-foreground`, label `font-medium`, `aria-current="step"`. Done: `Check` icon in the circle, label `text-foreground`. Upcoming: `text-muted-foreground`.
- Below `md`: only "Step {n} of 6" (`text-sm text-muted-foreground`) above the current step name (`text-lg font-semibold`).
- Footer: `outline` "Back" and `default` primary ("Next", or "Validate rows" / "Start import" on those steps), right aligned; below `sm` full width, primary first.

## 13. States

| State | Rule |
|---|---|
| Hover | Stock (installed base-nova): `bg-primary/80`, `bg-accent` on outline and ghost, `bg-muted/50` on table rows. Nothing is revealed only on hover. |
| Focus visible | Stock `focus-visible:ring-[3px] ring-ring/50 border-ring` with the darker `--ring` from section 2. Never remove outlines. Focus order follows DOM order, and the stock `SidebarProvider` renders the sidebar before `SidebarInset`: skip link, sidebar nav, sidebar trigger, org selector, user menu, page content (`main#content`). Below 768 px the sidebar is a closed sheet, so its nav is out of the tab order until opened. Dialogs trap focus and return it to the trigger. |
| Disabled | Stock `opacity-50 pointer-events-none`. When the reason isn't obvious, show it as help text next to the control, e.g. "No valid rows to import. Fix the file and upload it again." under a disabled "Start import". |
| Loading, first load | `Skeleton` shaped like the final content: 5 table rows of `h-4` bars, stat tiles with an `h-9 w-20` bar, chart area `h-64`. Set `aria-busy="true"` on the region. |
| Loading, refetch | Keep previous data (`placeholderData: keepPreviousData`), table at `opacity-60` with `aria-busy="true"`. No layout shift, no spinner overlay. |
| Loading, action | Button shows `LoaderCircle` (`animate-spin`) before its label, label switches to the progressive verb ("Saving...", "Uploading..."), button disabled. |
| Empty | Centered in the content area, `py-8`: muted icon, `text-base font-semibold` title, one-line `text-sm text-muted-foreground` description, at most one action. See copy below. |
| Error, data load | `Alert variant="destructive"` in place of the content: title "Couldn't load {thing}", description from the API message or "Check your connection and try again.", `outline` "Try again" button that refetches. |
| Error, not found | Includes cross-tenant 404s. Next.js `not-found`: "Page not found", "It may have been deleted, or you may not have access to it.", button "Go to dashboard". |
| Error, form | Field errors under the field (stock `FormMessage` / `FieldError`, `aria-invalid`, `aria-describedby`); server errors in an `Alert variant="destructive"` above the submit button. Focus the first invalid field on submit. |
| Success | `sonner` toast using the action's own verb: "Dataset created", "Invitation link copied", "Import started". |

Empty state copy:

| View | Title | Description | Action |
|---|---|---|---|
| Imports | No imports yet | Upload a CSV to bring rows into a dataset. | New import |
| Imports, filtered | No imports match these filters | Try a different status, dataset or date range. | Clear filters |
| Datasets (OWNER, ADMIN) | No datasets yet | A dataset defines the fields every imported row must match. | Create dataset |
| Datasets (MEMBER) | No datasets yet | Ask an owner or admin to create one. | none |
| Dataset records | No records yet | Records appear here after an import into this dataset finishes. | Import a CSV |
| Dashboard chart | No imports in the last 30 days | Imports you start will show up here by day. | New import |
| Dashboard recent imports | No imports yet | Your five latest imports will be listed here. | none |
| Row errors | No row errors | Every row passed validation. | none |
| Pending invitations | No pending invitations | Invite people by creating a link and sharing it with them. | Invite member |
| Mapping templates | No templates yet | Save a mapping during an import to reuse it next time. | none |

## 14. Accessibility rules (apply everywhere)

- Contrast: section 2 pairs only. No other text or tone combinations without re-checking.
- Status is never color alone: badges have icon and label, chart has legend, tooltip and an `sr-only` summary, failed counts are labelled, form errors are text.
- Icon-only buttons always have `aria-label` (sidebar trigger: stock `sr-only` "Toggle Sidebar"; user menu; row actions; pagination below `sm`).
- Touch targets: 44 px below `md` for icon buttons, pagination and table rows; stock sizes above.
- Motion: only functional motion (stock menu, dialog and sheet transitions, spinners, progress width). The global reduced-motion rule turns it all off. No page-load or scroll animations.
- Landmarks: `nav` (sidebar, pagination), `header` (top bar), `main#content`; one `h1` per page.

## 15. Recorded exceptions

Deliberate breaks from the rules above. Each is scoped to the named place only; don't generalise them.

| Rule broken | Where | Instead | Reason |
|---|---|---|---|
| Role-gated actions are hidden (section 9) | Settings, "Leave organization" for the last owner | Visible, Base UI `disabled` + `focusableWhenDisabled`, `data-disabled:opacity-50`, reason linked by `aria-describedby` | Every role can leave, so a missing button reads as a bug; the reason says how to unblock it. |
| Stock focus ring `ring-ring/50` (section 13) | `ui/button.tsx`, buttons with `focusableWhenDisabled` while disabled (last-owner Leave, busy and error-disabled buttons); also the members role select while read-only (`data-readonly:`) | `data-disabled:focus-visible:ring-ring` (full colour) alongside `data-disabled:opacity-50` | Element opacity halves the ring's alpha, so `ring/50` would show at about 1.7:1. The full colour at 50% opacity composites to the same value as `ring/50` at full opacity: 3.41:1 on `background`, the standard ring. The button itself stays dimmed, so it still reads as disabled. |
| Stock `border-input` on controls (section 6) | `ui/checkbox.tsx`, the unchecked box | `border-muted-foreground`, also while its field label has `:focus-visible` | `border-input` is 1.26:1 on `background`, below WCAG 1.4.11's 3:1 for a control's boundary; `muted-foreground` is about 5.49:1. Checked boxes keep `border-primary`. |
| Toasts are for success only (sections 6, 13) | Shell user menu, failed "Log out" | `toast.error` | The menu has closed, so there is no inline place for the message; every other logout button shows its error inline. |
| One primary action per view (section 6) | `/profile` | Two `default` buttons, "Save name" and "Change password", one per card | The cards are independent forms that save separately; making one `outline` would wrongly mark it as secondary. |
| Forms are `max-w-2xl` (section 5) | `/datasets/new` and the dataset Schema tab form | `max-w-5xl` for the form; the Details card inside it stays `max-w-2xl` | A field row (label, key, type, two flags, three buttons) needs about 900 px to sit on one line at `xl`; at 672 px it would wrap at every width. Below `xl` rows stack anyway. |
| `globals.css` takes only the section 2 edits | Pages with a sticky form action bar (`data-sticky-actions`: dataset create, Schema tab, import wizard) | One added rule: `html:has([data-sticky-actions]) { scroll-padding-block: 3.5rem 5rem; }` | Without it, a control focused by Tab scrolls into view underneath the sticky action bar at the bottom or the sticky `h-14` top bar (WCAG 2.4.11). Scoped by `:has`, so other pages are unaffected. |
| Wizard footer below `sm` is full width, primary first (section 12) | `/imports/new` | The dataset forms' sticky action bar (`data-sticky-actions`): Back and the primary side by side, each `flex-1 h-11`, Back on the left | Two stacked full-width buttons make the sticky bar about 120 px tall on a 390 px screen; side by side it is 68 px, matches the dataset forms, and keeps DOM order equal to visual order. |
| Stepper turns horizontal at `md` (section 12); layouts switch on viewport breakpoints (section 1) | `/imports/new`: the stepper and the Map and transform rows | Container queries on the wizard column (`@container/wizard`): stepper horizontal at `@4xl/wizard` (56 rem), mapping rows on one line at `@3xl/wizard` (48 rem) | At 768 px with the sidebar open the wizard column is about 464 px, and six labelled steps need about 830 px. The column width, not the viewport, decides whether they fit, and it changes when the sidebar collapses. |
