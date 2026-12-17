import { describe, expect, it } from "vitest";
import { type Day, activitySummary, dailyRows, formatStat } from "./logic";

const day = (date: string, c: Partial<Omit<Day, "date">> = {}): Day => ({
  date,
  completed: 0,
  completedWithErrors: 0,
  failed: 0,
  cancelled: 0,
  inProgress: 0,
  ...c,
});

describe("formatStat", () => {
  it("shows exact counts up to 999,999", () => {
    expect(formatStat(0)).toEqual({ text: "0", full: null });
    expect(formatStat(999_999)).toEqual({ text: "999,999", full: null });
  });

  it("compacts from a million and keeps the exact count", () => {
    expect(formatStat(1_000_000)).toEqual({ text: "1M", full: "1,000,000" });
    expect(formatStat(1_204_880)).toEqual({ text: "1.2M", full: "1,204,880" });
    expect(formatStat(2_500_000_000)).toEqual({ text: "2.5B", full: "2,500,000,000" });
  });
});

describe("activitySummary", () => {
  it("adds every series over the 30 days", () => {
    const activity = [day("2026-12-01", { completed: 2, failed: 1 }), day("2026-12-02", { completedWithErrors: 1, cancelled: 1, inProgress: 3 })];
    expect(activitySummary(activity)).toBe(
      "8 imports in the last 30 days: 2 completed, 1 completed with errors, 1 failed, 1 cancelled, 3 in progress.",
    );
  });

  it("uses the singular for one import", () => {
    expect(activitySummary([day("2026-12-01", { failed: 1 })])).toBe(
      "1 import in the last 30 days: 0 completed, 0 completed with errors, 1 failed, 0 cancelled, 0 in progress.",
    );
  });
});

describe("dailyRows", () => {
  it("keeps only days with imports, newest first, with a total", () => {
    const rows = dailyRows([day("2026-12-01", { completed: 1 }), day("2026-12-02"), day("2026-12-03", { failed: 2, inProgress: 1 })]);
    expect(rows.map((r) => [r.date, r.total])).toEqual([
      ["2026-12-03", 3],
      ["2026-12-01", 1],
    ]);
  });

  it("is empty when no day has imports", () => {
    expect(dailyRows([day("2026-12-01"), day("2026-12-02")])).toEqual([]);
  });
});
