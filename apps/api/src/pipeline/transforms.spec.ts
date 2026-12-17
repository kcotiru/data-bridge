import { describe, expect, it } from "vitest";
import { applyTransform, defaultTransforms } from "./transforms";
import type { Transform, Value } from "./types";

const run = (t: Transform, v: Value) => applyTransform(t, v);
const ok = (value: Value) => ({ ok: true, value });
const errType = (t: Transform, v: Value) => {
  const r = run(t, v);
  return r.ok ? "ok" : r.errorType;
};

describe("applyTransform", () => {
  it("TRIM, LOWERCASE, UPPERCASE work on strings only", () => {
    expect(run({ type: "TRIM" }, "  a ")).toEqual(ok("a"));
    expect(run({ type: "LOWERCASE" }, "AbC")).toEqual(ok("abc"));
    expect(run({ type: "UPPERCASE" }, "abc")).toEqual(ok("ABC"));
    expect(run({ type: "UPPERCASE" }, 5)).toEqual(ok(5));
    expect(run({ type: "TRIM" }, null)).toEqual(ok(null));
  });

  it("STRING_TO_NUMBER parses decimals with thousands separators", () => {
    const t: Transform = { type: "STRING_TO_NUMBER" };
    expect(run(t, "1,234.5")).toEqual(ok(1234.5));
    expect(run(t, "-12.5")).toEqual(ok(-12.5));
    expect(run(t, "42")).toEqual(ok(42));
  });

  it.each(["1,2,3", "1e5", "12.", "--1", "abc"])("STRING_TO_NUMBER rejects %j", (s) => {
    expect(errType({ type: "STRING_TO_NUMBER" }, s)).toBe("INVALID_NUMBER");
  });

  it("STRING_TO_NUMBER rejects a decimal too large to be finite, quoting the input", () => {
    const big = "9".repeat(400);
    const r = run({ type: "STRING_TO_NUMBER" }, big);
    expect(r.ok ? "ok" : r.errorType).toBe("INVALID_NUMBER");
    expect(r.ok ? "" : r.reason).toContain('"999');
  });

  it("PARSE_DATE keeps a year below 1000 padded to four digits", () => {
    expect(run({ type: "PARSE_DATE", format: "YYYY-MM-DD" }, "0123-05-01")).toEqual(ok("0123-05-01"));
  });

  it("converters leave empty and non-string values for the type check", () => {
    expect(run({ type: "STRING_TO_NUMBER" }, "")).toEqual(ok(""));
    expect(run({ type: "STRING_TO_BOOLEAN" }, null)).toEqual(ok(null));
    expect(run({ type: "PARSE_DATE", format: "YYYY-MM-DD" }, 7)).toEqual(ok(7));
  });

  it.each([
    ["true", true], ["FALSE", false], ["Yes", true], ["no", false], ["Y", true],
    ["n", false], ["1", true], ["0", false], ["t", true], ["F", false],
  ])("STRING_TO_BOOLEAN accepts %j", (s, b) => {
    expect(run({ type: "STRING_TO_BOOLEAN" }, s)).toEqual(ok(b));
  });

  it("STRING_TO_BOOLEAN rejects maybe", () => {
    expect(errType({ type: "STRING_TO_BOOLEAN" }, "maybe")).toBe("INVALID_BOOLEAN");
  });

  it("PARSE_DATE outputs YYYY-MM-DD and rejects impossible dates", () => {
    expect(run({ type: "PARSE_DATE", format: "MM/DD/YYYY" }, "02/29/2024")).toEqual(ok("2024-02-29"));
    expect(errType({ type: "PARSE_DATE", format: "MM/DD/YYYY" }, "02/29/2023")).toBe("INVALID_DATE");
    expect(run({ type: "PARSE_DATE", format: "DD/MM/YYYY" }, "31/01/2024")).toEqual(ok("2024-01-31"));
    expect(run({ type: "PARSE_DATE", format: "DD-MM-YYYY" }, "05-03-2024")).toEqual(ok("2024-03-05"));
    expect(run({ type: "PARSE_DATE", format: "YYYY/MM/DD" }, "2024/12/08")).toEqual(ok("2024-12-08"));
    expect(errType({ type: "PARSE_DATE", format: "YYYY-MM-DD" }, "2024-02-30")).toBe("INVALID_DATE");
    expect(errType({ type: "PARSE_DATE", format: "YYYY-MM-DD" }, "31/01/2024")).toBe("INVALID_DATE");
  });
});

describe("defaultTransforms", () => {
  it("is TRIM plus the type converter", () => {
    expect(defaultTransforms("STRING")).toEqual([{ type: "TRIM" }]);
    expect(defaultTransforms("EMAIL")).toEqual([{ type: "TRIM" }]);
    expect(defaultTransforms("NUMBER")).toEqual([{ type: "TRIM" }, { type: "STRING_TO_NUMBER" }]);
    expect(defaultTransforms("BOOLEAN")).toEqual([{ type: "TRIM" }, { type: "STRING_TO_BOOLEAN" }]);
    expect(defaultTransforms("DATE")).toEqual([{ type: "TRIM" }, { type: "PARSE_DATE", format: "YYYY-MM-DD" }]);
  });
});
