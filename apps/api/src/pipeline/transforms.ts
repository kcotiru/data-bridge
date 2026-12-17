import type { DateFormat, ErrorType, FieldType, StepResult, Transform, Value } from "./types";

const NUMBER_RE = /^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/;
const BOOLEANS: ReadonlyMap<string, boolean> = new Map([
  ["true", true], ["false", false], ["yes", true], ["no", false], ["y", true],
  ["n", false], ["1", true], ["0", false], ["t", true], ["f", false],
]);
const DATE_RE: Record<DateFormat, RegExp> = {
  "YYYY-MM-DD": /^(?<y>\d{4})-(?<m>\d{1,2})-(?<d>\d{1,2})$/,
  "MM/DD/YYYY": /^(?<m>\d{1,2})\/(?<d>\d{1,2})\/(?<y>\d{4})$/,
  "DD/MM/YYYY": /^(?<d>\d{1,2})\/(?<m>\d{1,2})\/(?<y>\d{4})$/,
  "DD-MM-YYYY": /^(?<d>\d{1,2})-(?<m>\d{1,2})-(?<y>\d{4})$/,
  "YYYY/MM/DD": /^(?<y>\d{4})\/(?<m>\d{1,2})\/(?<d>\d{1,2})$/,
};

/** Quotes a value for an error message, capped so stored messages stay small. */
export const show = (v: Value) => JSON.stringify(typeof v === "string" && v.length > 100 ? v.slice(0, 100) + "..." : v);

/** `YYYY-MM-DD` if the parts are a real calendar date, else null. */
export function isoDate(y: number, m: number, d: number): string | null {
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const ok = (value: Value): StepResult => ({ ok: true, value });
const fail = (errorType: ErrorType, reason: string): StepResult => ({ ok: false, errorType, reason });

export function applyTransform(t: Transform, v: Value): StepResult {
  // Non-strings pass through untouched; empty strings are left for the required check.
  if (typeof v !== "string") return ok(v);
  switch (t.type) {
    case "TRIM":
      return ok(v.trim());
    case "LOWERCASE":
      return ok(v.toLowerCase());
    case "UPPERCASE":
      return ok(v.toUpperCase());
  }
  if (v === "") return ok(v);
  switch (t.type) {
    case "STRING_TO_NUMBER": {
      // The regex alone lets 400 digits through as Infinity, which JSONB would store as null.
      const n = NUMBER_RE.test(v) ? Number(v.replaceAll(",", "")) : NaN;
      return Number.isFinite(n) ? ok(n) : fail("INVALID_NUMBER", `${show(v)} is not a valid number`);
    }
    case "STRING_TO_BOOLEAN": {
      const b = BOOLEANS.get(v.toLowerCase());
      return b === undefined
        ? fail("INVALID_BOOLEAN", `${show(v)} is not a valid boolean (use true/false, yes/no, y/n, 1/0 or t/f)`)
        : ok(b);
    }
    case "PARSE_DATE": {
      const g = DATE_RE[t.format].exec(v)?.groups;
      const iso = g ? isoDate(Number(g.y), Number(g.m), Number(g.d)) : null;
      return iso ? ok(iso) : fail("INVALID_DATE", `${show(v)} is not a valid date in the format ${t.format}`);
    }
  }
}

export function defaultTransforms(type: FieldType): Transform[] {
  switch (type) {
    case "NUMBER":
      return [{ type: "TRIM" }, { type: "STRING_TO_NUMBER" }];
    case "BOOLEAN":
      return [{ type: "TRIM" }, { type: "STRING_TO_BOOLEAN" }];
    case "DATE":
      return [{ type: "TRIM" }, { type: "PARSE_DATE", format: "YYYY-MM-DD" }];
    default:
      return [{ type: "TRIM" }];
  }
}
