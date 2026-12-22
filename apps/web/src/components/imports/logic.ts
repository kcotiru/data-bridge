import { formatDuration } from "../../lib/field-types"; // relative: vitest has no "@/" alias
import { clampPage } from "../../lib/pagination";
import type { ImportStatus } from "./import-status-badge";
import type { Import } from "./use-import";

/** The statuses history shows, in design-system section 7 order (apps/api imports.service.ts HISTORY_STATUSES). */
export const HISTORY_STATUSES = ["PENDING", "PROCESSING", "COMPLETED", "COMPLETED_WITH_ERRORS", "FAILED", "CANCELLED"] as const satisfies readonly ImportStatus[];
export type HistoryStatus = (typeof HISTORY_STATUSES)[number];
/** `mine`: My drafts, the caller's own DRAFT and VALIDATED imports (`mine=1`), which replaces the status filter. */
export type HistoryFilters = { status: HistoryStatus[]; mine: boolean; datasetId: string | null; from: string | null; to: string | null; page: number };
/** The API's page cap (`historyQuery`). */
export const MAX_PAGES = 10_000;

// zod 4's z.uuid() pattern, the one the API checks datasetId against.
const UUID = /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;
/** A YYYY-MM-DD day that exists (z.iso.date()): Date.parse rolls 2026-02-30 over to March, so round-trip it. */
const isDay = (s: string | null): s is string => {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(s);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(s);
};

/**
 * History filters from the URL, cleaned so a hand-edited or stale URL never reaches the API's 400 (brief
 * section 2): unknown, draft and repeated statuses, a non-UUID dataset and impossible dates are dropped,
 * `to` before `from` drops `to`, and the page is a whole number within the API's cap.
 */
export function parseHistoryFilters(p: URLSearchParams): HistoryFilters {
  const wanted = new Set(p.getAll("status"));
  const datasetId = p.get("datasetId");
  const from = p.get("from");
  const to = p.get("to");
  const f = isDay(from) ? from : null;
  const t = isDay(to) && !(f && f > to) ? to : null;
  const mine = p.get("mine") === "1";
  return {
    status: mine ? [] : HISTORY_STATUSES.filter((s) => wanted.has(s)),
    mine,
    datasetId: datasetId && UUID.test(datasetId) ? datasetId : null,
    from: f,
    to: t,
    page: clampPage(p.get("page"), MAX_PAGES),
  };
}

/** The URL (and API) query for `f`: repeated `status=`, page 1 left out. */
export function historySearch(f: HistoryFilters): URLSearchParams {
  const p = new URLSearchParams();
  for (const s of f.status) p.append("status", s);
  if (f.mine) p.set("mine", "1");
  if (f.datasetId) p.set("datasetId", f.datasetId);
  if (f.from) p.set("from", f.from);
  if (f.to) p.set("to", f.to);
  if (f.page > 1) p.set("page", String(f.page));
  return p;
}

export const hasFilters = (f: HistoryFilters) => f.status.length > 0 || f.mine || !!f.datasetId || !!f.from || !!f.to;

/** The browser's IANA zone: history day filters and dashboard days are counted in it. */
export const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The `GET /imports` query: the URL's, the draft statuses for My drafts, and the zone the From/To days are in. */
export function historyApiSearch(f: HistoryFilters, tz = timeZone()): URLSearchParams {
  const p = historySearch(f);
  if (f.mine) for (const s of ["DRAFT", "VALIDATED"]) p.append("status", s);
  p.set("tz", tz);
  return p;
}

const DRAFT_STAGE = new Set<ImportStatus>(["DRAFT", "VALIDATING", "VALIDATED"]);
/** URL contract with the imports pages (brief section 0): drafts resume in the wizard, the rest open their detail page. */
export const importHref = (orgId: string, i: { id: string; status: ImportStatus }) =>
  DRAFT_STAGE.has(i.status)
    ? `/orgs/${orgId}/imports/new?importId=${encodeURIComponent(i.id)}`
    : `/orgs/${orgId}/imports/${encodeURIComponent(i.id)}`;

/** The Timings card's Duration (brief section 3). PENDING with a start time: a failed run was retried and waits in the queue. */
export function durationLabel(imp: Pick<Import, "status" | "startedAt" | "finishedAt">): string {
  if (!imp.startedAt) return "Not started";
  if (imp.finishedAt) return formatDuration(Date.parse(imp.finishedAt) - Date.parse(imp.startedAt));
  return imp.status === "PENDING" ? "Queued for retry" : "Still running";
}

/** Brief section 0 status matrix: the detail card's actions. Download needs rows with errors in either phase. */
export function importActions(imp: Pick<Import, "status" | "cancelRequestedAt" | "invalidRows" | "failedCount">) {
  const errorRows = imp.invalidRows > 0 || imp.failedCount > 0;
  const s = imp.status;
  return {
    retry: s === "FAILED",
    cancel: s === "PENDING" || s === "FAILED" || s === "PROCESSING" ? (s === "PROCESSING" && imp.cancelRequestedAt ? "cancelling" : "ready") : null,
    download: (s === "COMPLETED_WITH_ERRORS" || s === "FAILED" || s === "CANCELLED") && errorRows,
  } as { retry: boolean; cancel: "ready" | "cancelling" | null; download: boolean };
}

type Counts<B> = { total: number | null; breakdown: B | null };
/**
 * `GET /imports/:id/errors` sends `total` and `breakdown` on page 1 only (null after it, so the groupBy runs
 * once). Fills them in from page 1's response; undefined until both are known.
 */
export function withPageOneCounts<P extends Counts<B>, B>(
  page: P | undefined,
  pageOne: Counts<B> | undefined,
): (P & { total: number; breakdown: B }) | undefined {
  const total = page?.total ?? pageOne?.total;
  const breakdown = page?.breakdown ?? pageOne?.breakdown;
  return page && total != null && breakdown != null ? { ...page, total, breakdown } : undefined;
}
