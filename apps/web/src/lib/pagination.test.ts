import { describe, expect, it } from "vitest";
import { clampPage, pageCount } from "./pagination";

describe("pageCount", () => {
  it.each<[number, number]>([
    // total, pages (pageSize 50, at most 200 pages)
    [0, 1],
    [1, 1],
    [50, 1],
    [51, 2],
    [10_000, 200],
    [40_000, 200],
  ])("%i records make %i pages", (total, pages) => {
    expect(pageCount(total, 50, 200)).toBe(pages);
  });
});

describe("clampPage", () => {
  it.each<[string | null, number]>([
    // ?page= value, page shown with 3 pages
    [null, 1],
    ["", 1],
    ["abc", 1],
    ["0", 1],
    ["-2", 1],
    ["1.5", 1],
    ["2", 2],
    ["3", 3],
    ["4", 3],
    ["999999", 3],
  ])("page %j clamps to %i", (raw, page) => {
    expect(clampPage(raw, 3)).toBe(page);
  });
});
