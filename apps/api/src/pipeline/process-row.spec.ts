import { describe, expect, it } from "vitest";
import { normalizeUnique } from "./normalize";
import { formatError, processRow } from "./process-row";
import type { FieldDef, ImportConfig } from "./types";

const field = (key: string, type: FieldDef["type"], required = false): FieldDef => ({
  id: key, key, label: key, type, required, unique: false,
});
const fields = [field("email", "EMAIL", true), field("age", "NUMBER")];
const headers = ["E-mail", "Age"];
const config: ImportConfig = {
  mappings: [
    { fieldKey: "email", sourceColumn: "E-mail", transforms: [{ type: "TRIM" }] },
    { fieldKey: "age", sourceColumn: "Age", transforms: [{ type: "TRIM" }, { type: "STRING_TO_NUMBER" }] },
  ],
};

describe("processRow", () => {
  it("maps, transforms and types values", () => {
    const r = processRow([" a@b.io ", "1,200"], 2, headers, config, fields);
    expect(r.errors).toEqual([]);
    expect(r.values).toEqual({ email: "a@b.io", age: 1200 });
  });

  it("a ragged row gives exactly one MALFORMED_ROW", () => {
    const r = processRow(["a@b.io"], 7, headers, config, fields);
    expect(r.errors).toEqual([
      { rowNumber: 7, sourceColumn: null, fieldKey: null, errorType: "MALFORMED_ROW", message: "expected 2 columns but found 1" },
    ]);
  });

  it("errors echo the row number and the mapped header", () => {
    const r = processRow(["bob@", "abc"], 14, headers, config, fields);
    expect(r.errors).toEqual([
      { rowNumber: 14, sourceColumn: "E-mail", fieldKey: "email", errorType: "INVALID_EMAIL", message: '"bob@" is not a valid email address' },
      { rowNumber: 14, sourceColumn: "Age", fieldKey: "age", errorType: "INVALID_NUMBER", message: '"abc" is not a valid number' },
    ]);
  });

  it("unmapped optional fields are null, unmapped required ones are REQUIRED_MISSING", () => {
    const r = processRow(["a@b.io", "1"], 3, headers, { mappings: [] }, fields);
    expect(r.values.age).toBeNull();
    expect(r.errors).toEqual([
      { rowNumber: 3, sourceColumn: null, fieldKey: "email", errorType: "REQUIRED_MISSING", message: "a value is required" },
    ]);
  });

  it("a whitespace-only cell in a required field with TRIM is REQUIRED_MISSING", () => {
    const r = processRow(["   ", "1"], 5, headers, config, fields);
    expect(r.errors).toEqual([
      { rowNumber: 5, sourceColumn: "E-mail", fieldKey: "email", errorType: "REQUIRED_MISSING", message: "a value is required" },
    ]);
  });

  it("is prototype-safe for a field keyed constructor", () => {
    const r = processRow(["x"], 2, ["X"], { mappings: [] }, [field("constructor", "STRING")]);
    expect(r.errors).toEqual([]);
    expect(r.values.constructor).toBeNull();
    expect(Object.keys(r.values)).toEqual(["constructor"]);
    expect(Object.getPrototypeOf(r.values)).toBeNull();
  });

  it("ignores a mapping for a column that is not a header of this file", () => {
    const r = processRow(["x"], 2, ["X"], { mappings: [{ fieldKey: "f", sourceColumn: "toString", transforms: [] }] }, [field("f", "STRING")]);
    expect(r.values.f).toBeNull();
  });

  it("TRIM then EMAIL makes ' Bob@x.com' and 'bob@x.com' normalize equal", () => {
    const one = processRow([" Bob@x.com", ""], 2, headers, config, fields);
    const two = processRow(["bob@x.com", ""], 3, headers, config, fields);
    expect(normalizeUnique("EMAIL", one.values.email)).toBe(normalizeUnique("EMAIL", two.values.email));
  });
});

describe("formatError", () => {
  it("uses the spec message style", () => {
    expect(formatError({ rowNumber: 14, sourceColumn: "E-mail", fieldKey: "email", errorType: "INVALID_EMAIL", message: '"bob@" is not a valid email address' }))
      .toBe('Row 14, column "E-mail": "bob@" is not a valid email address.');
    expect(formatError({ rowNumber: 3, sourceColumn: null, fieldKey: "email", errorType: "REQUIRED_MISSING", message: "a value is required" }))
      .toBe('Row 3, field "email": a value is required.');
    expect(formatError({ rowNumber: 7, sourceColumn: null, fieldKey: null, errorType: "MALFORMED_ROW", message: "expected 2 columns but found 1" }))
      .toBe("Row 7: expected 2 columns but found 1.");
  });
});
