/** Pages for `total` rows, at least 1 (an empty table still shows page 1), capped where the API stops paging. */
export const pageCount = (total: number, pageSize: number, maxPages: number) =>
  Math.min(Math.max(1, Math.ceil(total / pageSize)), maxPages);

/** The `?page=` value as a page that exists: anything invalid is 1, anything past the end is the last page. */
export function clampPage(raw: string | null, pages: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, pages) : 1;
}
