import { describe, expect, it } from "vitest";
import { suggestMappings } from "./suggest";
import type { FieldDef } from "./types";

const field = (key: string, label: string, type: FieldDef["type"] = "STRING"): FieldDef => ({
  id: key, key, label, type, required: false, unique: false,
});

describe("suggestMappings", () => {
  it("matches headers to field keys or labels after normalizing", () => {
    const r = suggestMappings(["E-mail", "Full Name"], [field("email", "Email", "EMAIL"), field("full_name", "Name")]);
    expect(r).toEqual([
      { fieldKey: "email", sourceColumn: "E-mail", transforms: [{ type: "TRIM" }] },
      { fieldKey: "full_name", sourceColumn: "Full Name", transforms: [{ type: "TRIM" }] },
    ]);
  });

  it("never maps a header twice and leaves the rest unmapped", () => {
    const r = suggestMappings(["Email"], [field("email", "Email"), field("work_email", "Email")]);
    expect(r.map((m) => m.sourceColumn)).toEqual(["Email", null]);
  });

  it("a field-key match beats an earlier field's label match", () => {
    const r = suggestMappings(["Email"], [field("work_email", "Email"), field("email", "E-mail")]);
    expect(r.map((m) => m.sourceColumn)).toEqual([null, "Email"]);
  });

  it("pre-fills transforms by type", () => {
    const [m] = suggestMappings(["Age"], [field("age", "Age", "NUMBER")]);
    expect(m.transforms).toEqual([{ type: "TRIM" }, { type: "STRING_TO_NUMBER" }]);
  });
});
