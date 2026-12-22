import { countOf, formatCount } from "../../lib/field-types"; // relative: vitest has no "@/" alias
import type { ImportListItem } from "../imports/history";

type Counts = { completed: number; completedWithErrors: number; failed: number; cancelled: number; inProgress: number };
/** One day (in the `tz` the page sends) of `GET /dashboard` activity (apps/api dashboard.service.ts): always 30, oldest first, empty days zero. */
export type Day = Counts & { date: string };
export type Dashboard = {
  totals: Counts & { total: number; recordsProcessed: number };
  activity: Day[];
  recent: ImportListItem[];
};

/** Design-system section 8 series, bottom of the stack first. Also a valid shadcn `ChartConfig`. */
export const series = {
  completed: { label: "Completed", color: "var(--success)" },
  completedWithErrors: { label: "Completed with errors", color: "var(--warning)" },
  failed: { label: "Failed", color: "var(--destructive)" },
  cancelled: { label: "Cancelled", color: "var(--muted-foreground)" },
  inProgress: { label: "Queued or processing", color: "var(--info)" },
};
export const seriesKeys = Object.keys(series) as (keyof Counts)[];

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
/** A stat tile figure: exact up to 999,999, then "1.2M" with the exact count in `full` (brief section 4). */
export const formatStat = (n: number) => (n < 1_000_000 ? { text: formatCount(n), full: null } : { text: compact.format(n), full: formatCount(n) });

const dayFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
/** "17 Nov" for a YYYY-MM-DD day. A bare date parses as UTC midnight, so it is formatted in UTC to keep the day. */
export const formatDay = (date: string) => dayFormat.format(new Date(date));

const sum = (days: Day[], key: keyof Counts) => days.reduce((n, d) => n + d[key], 0);
const dayTotal = (d: Day) => seriesKeys.reduce((n, k) => n + d[k], 0);

/** The chart's screen-reader summary (design-system section 8). */
export function activitySummary(days: Day[]): string {
  const [completed, withErrors, failed, cancelled, inProgress] = seriesKeys.map((k) => formatCount(sum(days, k)));
  const total = days.reduce((n, d) => n + dayTotal(d), 0);
  return `${countOf(total, "import")} in the last 30 days: ${completed} completed, ${withErrors} completed with errors, ${failed} failed, ${cancelled} cancelled, ${inProgress} in progress.`;
}

/** "Show daily numbers" rows: days with at least one import, newest first. */
export const dailyRows = (days: Day[]) =>
  days
    .map((d) => ({ ...d, total: dayTotal(d) }))
    .filter((d) => d.total > 0)
    .reverse();
