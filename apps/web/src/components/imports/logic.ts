import { clampPage } from "../../lib/pagination"; // relative: vitest has no "@/" alias
import type { ImportStatus } from "./import-status-badge";
import type { Import } from "./use-import";

/** The statuses history shows, in design-system section 7 order (apps/api imports.service.ts HISTORY_STATUSES). */
export const HISTORY_STATUSES = ["PENDING", "PROCESSING", "COMPLETED", "COMPLETED_WITH_ERRORS", "FAILED", "CANCELLED"] as const satisfies readonly ImportStatus[];
export type HistoryStatus = (typeof HISTORY_STATUSES)[number];
export type HistoryFilters = { status: HistoryStatus[]; datasetId: string | null; from: string | null; to: string | null; page: number };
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
  return {
    status: HISTORY_STATUSES.filter((s) => wanted.has(s)),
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
  if (f.datasetId) p.set("datasetId", f.datasetId);
  if (f.from) p.set("from", f.from);
  if (f.to) p.set("to", f.to);
  if (f.page > 1) p.set("page", String(f.page));
  return p;
}

export const hasFilters = (f: HistoryFilters) => f.status.length > 0 || !!f.datasetId || !!f.from || !!f.to;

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
