import { pipeline, type Readable, Transform } from "node:stream";
import { CsvError, parse } from "csv-parse";

export const MAX_RECORD_CHARS = 1024 * 1024;
export const MAX_COLUMNS = 500;
export const MAX_HEADER_CHARS = 200;
const NUL = String.fromCharCode(0);

/** A file-level problem the user can fix; `message` is safe to show. */
export class CsvFormatError extends Error {}

export const MAX_CELLS = 10_000;
const tooManyCells = `A row has more than ${MAX_CELLS} cells`;

// csv-parse cast hook: no allocation on the normal path. csv-parse catches the throw and fails the parse with it.
function capCells(value: string, ctx: { index: number }): string {
  if (ctx.index >= MAX_CELLS) throw new CsvFormatError(tooManyCells);
  return value;
}

// Passes bytes through unchanged and fails on anything that is not UTF-8 (spec section 9 file rules).
function utf8Only() {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const fail = () => new CsvFormatError("The file is not UTF-8 text");
  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      try {
        decoder.decode(chunk, { stream: true });
        cb(null, chunk);
      } catch {
        cb(fail());
      }
    },
    flush(cb) {
      try {
        decoder.decode();
        cb();
      } catch {
        cb(fail());
      }
    },
  });
}

/**
 * Streams records from a CSV. The first record is the header row (trimmed); `rowNumber` follows spreadsheet
 * convention (header = 1) and counts records, so a quoted multi-line cell does not shift later rows.
 * Errors (bad UTF-8, csv-parse errors, source stream errors) surface from `headers` or from iterating `rows`.
 */
export function readCsv(input: Readable): { headers: Promise<string[]>; rows: AsyncIterable<{ rowNumber: number; cells: string[] }> } {
  // max_record_size bounds the characters of a record but not its delimiters, so a row of commas is also
  // capped by cell count in cast (called once per field, before the field joins the record).
  const parser = parse({
    bom: true,
    relax_column_count: true,
    skip_empty_lines: true,
    max_record_size: MAX_RECORD_CHARS,
    cast: capCells,
  });
  pipeline(input, utf8Only(), parser, () => {}); // errors reach the parser, and so the iterator below
  const iter: AsyncIterator<string[]> = parser[Symbol.asyncIterator]();
  const next = () =>
    iter.next().catch((e: unknown) => {
      throw e instanceof CsvError ? new CsvFormatError(`Invalid CSV: ${e.message.slice(0, 200)}`) : e;
    });
  const headers = next().then((r) => (r.done ? [] : r.value.map((h) => h.trim())));
  headers.catch(() => {}); // callers that only iterate rows still see the error there
  async function* rows() {
    await headers;
    for (let rowNumber = 2; ; rowNumber++) {
      const r = await next();
      if (r.done) return;
      yield { rowNumber, cells: r.value };
    }
  }
  return { headers, rows: rows() };
}

export function assertHeaders(headers: string[]): void {
  if (headers.length === 0) throw new CsvFormatError("The file is empty; a header row is required");
  if (headers.length > MAX_COLUMNS) throw new CsvFormatError(`The file has more than ${MAX_COLUMNS} columns`);
  const seen = new Set<string>();
  for (const [i, raw] of headers.entries()) {
    const h = raw.trim();
    const col = `Header in column ${i + 1}`;
    if (h === "") throw new CsvFormatError(`${col} is blank`);
    if (h.length > MAX_HEADER_CHARS) throw new CsvFormatError(`${col} is longer than ${MAX_HEADER_CHARS} characters`);
    if (h.includes(NUL)) throw new CsvFormatError(`${col} contains a NUL character`);
    // h is at most MAX_HEADER_CHARS here, so the echo is bounded
    if (seen.has(h)) throw new CsvFormatError(`Duplicate header "${h}"`);
    seen.add(h);
  }
}
