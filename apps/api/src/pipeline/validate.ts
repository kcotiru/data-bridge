import { isoDate, show } from "./transforms";
import type { FieldDef, StepResult, Value } from "./types";

// Domain labels exclude "." so each character has one way to match: linear time, no backtracking blow-up.
export const EMAIL_RE = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;
const MAX_EMAIL_CHARS = 254; // RFC 5321 path limit; also caps regex work on a 1 MiB cell
const DECIMAL_RE = /^-?\d+(\.\d+)?$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Checks a transformed value against the field type. Strict-form strings are accepted without a transform. */
export function validateValue(field: Pick<FieldDef, "type" | "required">, v: Value): StepResult {
  if (v === null || v === "") {
    return field.required ? { ok: false, errorType: "REQUIRED_MISSING", reason: "a value is required" } : { ok: true, value: null };
  }
  const mismatch = (want: string): StepResult => ({
    ok: false,
    errorType: "TYPE_MISMATCH",
    reason: `expected ${want} but got the ${typeof v} ${show(v)}`,
  });

  switch (field.type) {
    case "STRING":
      return typeof v === "string" ? { ok: true, value: v } : mismatch("text");
    case "EMAIL":
      if (typeof v !== "string") return mismatch("an email address");
      return v.length <= MAX_EMAIL_CHARS && EMAIL_RE.test(v) ? { ok: true, value: v } : { ok: false, errorType: "INVALID_EMAIL", reason: `${show(v)} is not a valid email address` };
    case "NUMBER":
      if (typeof v === "boolean") return mismatch("a number");
      if ((typeof v === "number" || DECIMAL_RE.test(v)) && Number.isFinite(Number(v))) return { ok: true, value: Number(v) };
      return { ok: false, errorType: "INVALID_NUMBER", reason: `${show(v)} is not a valid number` };
    case "BOOLEAN":
      if (typeof v === "boolean") return { ok: true, value: v };
      if (typeof v !== "string") return mismatch("a boolean");
      if (v === "true" || v === "false") return { ok: true, value: v === "true" };
      return { ok: false, errorType: "INVALID_BOOLEAN", reason: `${show(v)} is not a valid boolean (use true or false)` };
    case "DATE": {
      if (typeof v !== "string") return mismatch("a date");
      const m = ISO_DATE_RE.exec(v);
      const iso = m ? isoDate(Number(m[1]), Number(m[2]), Number(m[3])) : null;
      return iso ? { ok: true, value: iso } : { ok: false, errorType: "INVALID_DATE", reason: `${show(v)} is not a valid date (expected YYYY-MM-DD)` };
    }
  }
}
