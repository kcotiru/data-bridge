import { describe, expect, it } from "vitest";
import { durationLabel, hasFilters, withPageOneCounts, historyApiSearch, historySearch, importActions, importHref, parseHistoryFilters } from "./logic";

const parse = (qs: string) => parseHistoryFilters(new URLSearchParams(qs));
const ID = "0b9f4c1e-7a2d-4e8b-9c3f-5d6a7b8c9d0e";

describe("parseHistoryFilters", () => {
  it("reads every filter", () => {
    expect(parse(`status=FAILED&status=PENDING&datasetId=${ID}&from=2026-12-01&to=2026-12-08&page=3`)).toEqual({
      status: ["PENDING", "FAILED"], // section 7 order, whatever the URL order
      datasetId: ID,
      from: "2026-12-01",
      to: "2026-12-08",
      page: 3,
      mine: false,
    });
  });

  it("reads My drafts and drops the history statuses it replaces", () => {
    expect(parse("mine=1&status=FAILED")).toMatchObject({ mine: true, status: [] });
    expect(parse("mine=true")).toMatchObject({ mine: false });
  });

  it("defaults to no filters on page 1", () => {
    expect(parse("")).toEqual({ status: [], mine: false, datasetId: null, from: null, to: null, page: 1 });
  });

  it.each([
    ["unknown and draft statuses", "status=NOPE&status=DRAFT&status=VALIDATED&status=COMPLETED", { status: ["COMPLETED"] }],
    ["duplicate statuses", "status=FAILED&status=FAILED", { status: ["FAILED"] }],
    ["a lowercase status", "status=failed", { status: [] }],
    ["a non-UUID dataset", "datasetId=abc", { datasetId: null }],
    ["a UUID with a bad version digit", "datasetId=0b9f4c1e-7a2d-9e8b-9c3f-5d6a7b8c9d0e", { datasetId: null }],
    ["a repeated dataset keeps the first", `datasetId=${ID}&datasetId=x`, { datasetId: ID }],
    ["a malformed date", "from=12/01/2026&to=2026-1-8", { from: null, to: null }],
    ["a day that doesn't exist", "from=2026-02-29&to=2026-04-31", { from: null, to: null }],
    ["a leap day", "from=2024-02-29", { from: "2024-02-29" }],
    ["from after to drops to", "from=2026-12-09&to=2026-12-08", { from: "2026-12-09", to: null }],
    ["the same day twice", "from=2026-12-08&to=2026-12-08", { from: "2026-12-08", to: "2026-12-08" }],
    ["page 0", "page=0", { page: 1 }],
    ["a fractional page", "page=2.5", { page: 1 }],
    ["a page past the API cap", "page=10001", { page: 10_000 }],
  ])("drops %s", (_, qs, expected) => expect(parse(qs)).toMatchObject(expected));
});

describe("historySearch", () => {
  it("writes the cleaned filters back, page 1 left out", () => {
    const cleaned = historySearch(parse(`status=PENDING&status=bad&status=PENDING&datasetId=${ID}&from=2026-12-01&page=1&utm=x`));
    expect(cleaned.toString()).toBe(`status=PENDING&datasetId=${ID}&from=2026-12-01`);
  });

  it("round-trips a clean URL unchanged", () => {
    const qs = `status=PROCESSING&status=FAILED&datasetId=${ID}&from=2026-12-01&to=2026-12-08&page=4`;
    expect(historySearch(parse(qs)).toString()).toBe(qs);
  });
});

describe("historyApiSearch", () => {
  it("sends the browser's time zone for the day bounds", () => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(historyApiSearch(parse("from=2026-12-01")).get("tz")).toBe(zone);
    expect(historyApiSearch(parse("from=2026-12-01"), "Asia/Kolkata").toString()).toBe("from=2026-12-01&tz=Asia%2FKolkata");
  });

  it("asks for the caller's drafts under My drafts", () => {
    expect(historyApiSearch(parse("mine=1&page=2"), "UTC").toString()).toBe("mine=1&page=2&status=DRAFT&status=VALIDATED&tz=UTC");
  });
});

describe("importHref", () => {
  it.each([
    ["DRAFT", "/orgs/o1/imports/new?importId=i%201"],
    ["VALIDATING", "/orgs/o1/imports/new?importId=i%201"],
    ["VALIDATED", "/orgs/o1/imports/new?importId=i%201"],
    ["PENDING", "/orgs/o1/imports/i%201"],
    ["COMPLETED", "/orgs/o1/imports/i%201"],
  ] as const)("%s", (status, href) => expect(importHref("o1", { id: "i 1", status })).toBe(href));
});

describe("durationLabel", () => {
  const at = { startedAt: "2026-12-08T10:00:00Z", finishedAt: null };
  it.each<[string, Parameters<typeof durationLabel>[0], string]>([
    ["not started", { status: "PENDING", startedAt: null, finishedAt: null }, "Not started"],
    ["queued again after a retry", { status: "PENDING", ...at }, "Queued for retry"],
    ["processing", { status: "PROCESSING", ...at }, "Still running"],
    ["finished", { status: "COMPLETED", ...at, finishedAt: "2026-12-08T10:00:42Z" }, "42 s"],
  ])("%s", (_, imp, label) => expect(durationLabel(imp)).toBe(label));
});

describe("hasFilters", () => {
  it("ignores the page", () => expect(hasFilters(parse("page=3"))).toBe(false));
  it.each(["status=FAILED", "mine=1", `datasetId=${ID}`, "from=2026-12-01", "to=2026-12-01"])("%s counts", (qs) =>
    expect(hasFilters(parse(qs))).toBe(true),
  );
});

describe("importActions", () => {
  const imp = { cancelRequestedAt: null, invalidRows: 0, failedCount: 0 };
  const none = { retry: false, cancel: null, download: false };
  it.each<[string, Parameters<typeof importActions>[0], ReturnType<typeof importActions>]>([
    ["queued: cancel", { ...imp, status: "PENDING" }, { ...none, cancel: "ready" }],
    ["processing: cancel", { ...imp, status: "PROCESSING" }, { ...none, cancel: "ready" }],
    ["processing after a cancel request", { ...imp, status: "PROCESSING", cancelRequestedAt: "2026-12-08T10:00:00Z" }, { ...none, cancel: "cancelling" }],
    ["completed: nothing", { ...imp, status: "COMPLETED" }, none],
    ["completed with errors: download", { ...imp, status: "COMPLETED_WITH_ERRORS", failedCount: 3 }, { ...none, download: true }],
    ["failed, no error rows: retry and cancel", { ...imp, status: "FAILED" }, { retry: true, cancel: "ready", download: false }],
    ["failed with invalid rows it never reached", { ...imp, status: "FAILED", invalidRows: 2 }, { retry: true, cancel: "ready", download: true }],
    ["cancelled, no error rows: nothing", { ...imp, status: "CANCELLED" }, none],
    ["cancelled with failed rows: download", { ...imp, status: "CANCELLED", failedCount: 1 }, { ...none, download: true }],
    ["a draft: nothing", { ...imp, status: "VALIDATED", invalidRows: 4 }, none],
  ])("%s", (_, input, expected) => expect(importActions(input)).toEqual(expected));
});

describe("withPageOneCounts", () => {
  const pageOne = { items: [{ id: "a" }], total: 120, breakdown: { REQUIRED: 80, INVALID_EMAIL: 40 } };

  it("keeps page 1's total and breakdown on later pages, where the API sends null", () => {
    const pageTwo = { items: [{ id: "b" }], total: null, breakdown: null };
    expect(withPageOneCounts(pageTwo, pageOne)).toEqual({ items: [{ id: "b" }], total: 120, breakdown: { REQUIRED: 80, INVALID_EMAIL: 40 } });
  });

  it("returns page 1 as it is, and nothing while page 1's counts are not loaded", () => {
    expect(withPageOneCounts(pageOne, pageOne)).toEqual(pageOne);
    expect(withPageOneCounts({ items: [], total: null, breakdown: null }, undefined)).toBeUndefined();
    expect(withPageOneCounts(undefined, pageOne)).toBeUndefined();
  });
});
