import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { assertHeaders, CsvFormatError, readCsv } from "./csv";

async function read(text: string | Buffer) {
  const csv = readCsv(Readable.from([Buffer.from(text)]));
  const headers = await csv.headers;
  const rows = [];
  for await (const r of csv.rows) rows.push(r);
  return { headers, rows };
}

describe("readCsv", () => {
  it("strips a BOM from the first header and trims headers", async () => {
    const { headers } = await read("\uFEFF Email ,Name\na,b\n");
    expect(headers).toEqual(["Email", "Name"]);
  });

  it("CRLF gives the same rows as LF", async () => {
    const lf = await read("a,b\n1,2\n3,4\n");
    const crlf = await read("a,b\r\n1,2\r\n3,4\r\n");
    expect(crlf).toEqual(lf);
    expect(lf.rows).toEqual([
      { rowNumber: 2, cells: ["1", "2"] },
      { rowNumber: 3, cells: ["3", "4"] },
    ]);
  });

  it("keeps quoted commas and embedded newlines in one cell; rowNumber counts records", async () => {
    const { rows } = await read('a,b\n"x, y","line1\nline2"\nlast,row\n');
    expect(rows).toEqual([
      { rowNumber: 2, cells: ["x, y", "line1\nline2"] },
      { rowNumber: 3, cells: ["last", "row"] },
    ]);
  });

  it("tolerates rows with a different column count", async () => {
    const { rows } = await read("a,b\n1\n1,2,3\n");
    expect(rows.map((r) => r.cells)).toEqual([["1"], ["1", "2", "3"]]);
  });

  it("an empty input gives no headers", async () => {
    expect(await read("")).toEqual({ headers: [], rows: [] });
  });

  it("rejects a record over 1 MiB as a format error", async () => {
    await expect(read(`a\n${"x".repeat(1024 * 1024 + 1024)}\n`)).rejects.toBeInstanceOf(CsvFormatError);
  });

  it("rejects a row of more than 10,000 cells, in the header or the data", async () => {
    const commas = ",".repeat(20_000);
    await expect(read(`${commas}\n1\n`)).rejects.toThrow(new CsvFormatError("A row has more than 10000 cells"));
    await expect(read(`a\n${commas}\n`)).rejects.toThrow(new CsvFormatError("A row has more than 10000 cells"));
  });

  it("accepts a row of exactly 10,000 cells", async () => {
    const { rows } = await read(`a\n${",".repeat(9_999)}\n`);
    expect(rows[0].cells).toHaveLength(10_000);
  });

  it("rejects bytes that are not UTF-8", async () => {
    await expect(read(Buffer.from([0x61, 0x2c, 0xff, 0xfe, 0x0a]))).rejects.toBeInstanceOf(CsvFormatError);
  });
});

describe("assertHeaders", () => {
  it("rejects duplicates after trimming", () => {
    expect(() => assertHeaders([" Email", "Email "])).toThrow(CsvFormatError);
    expect(() => assertHeaders([" Email", "Email "])).toThrow(/duplicate/i);
  });

  it("rejects a blank header", () => {
    expect(() => assertHeaders(["a", " ", "c"])).toThrow(CsvFormatError);
  });

  it("rejects an empty header row", () => {
    expect(() => assertHeaders([])).toThrow(CsvFormatError);
  });

  it("rejects more than 500 columns", () => {
    const cols = (n: number) => Array.from({ length: n }, (_, i) => `c${i}`);
    expect(() => assertHeaders(cols(500))).not.toThrow();
    expect(() => assertHeaders(cols(501))).toThrow(CsvFormatError);
  });

  it("rejects a header longer than 200 characters", () => {
    expect(() => assertHeaders(["h".repeat(200)])).not.toThrow();
    expect(() => assertHeaders(["h".repeat(201)])).toThrow(CsvFormatError);
  });

  it("rejects a NUL in a header", () => {
    expect(() => assertHeaders(["a", `b${String.fromCharCode(0)}c`])).toThrow(CsvFormatError);
  });

  it("caps the header echoed in error messages", () => {
    try {
      assertHeaders(["x".repeat(5000)]);
    } catch (e) {
      expect((e as Error).message.length).toBeLessThan(300);
    }
    expect.assertions(1);
  });

  it("accepts unique headers, including prototype names", () => {
    expect(() => assertHeaders(["a", "__proto__", "constructor"])).not.toThrow();
  });
});
