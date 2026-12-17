import { describe, expect, it } from "vitest";
import type { DatasetField } from "@/components/datasets/schema";
import type { Import } from "@/components/imports/use-import";
import { applyTemplate, fileProblem, mappingSchema, startMapping, stepFor } from "./logic";
import { chainSummary } from "./transforms";

describe("fileProblem", () => {
  const csv = { name: "people.CSV", size: 345 };
  it.each<[string, { name: string; size: number }[], string | null]>([
    ["a csv, any case", [csv], null],
    ["two files", [csv, csv], "Drop one file at a time."],
    ["not .csv", [{ name: "people.xlsx", size: 10 }], "Choose a file that ends in .csv."],
    ["empty", [{ name: "a.csv", size: 0 }], "This file is empty."],
    ["exactly 20 MB", [{ name: "a.csv", size: 20_971_520 }], null],
    ["over 20 MB", [{ name: "a.csv", size: 20_971_521 }], "This file is larger than 20 MB. Split it into smaller files and import each one."],
  ])("%s", (_, files, problem) => expect(fileProblem(files)).toBe(problem));
});

describe("stepFor", () => {
  it.each<[string, Parameters<typeof stepFor>, ReturnType<typeof stepFor>]>([
    ["no draft starts at 1", [undefined, null], 1],
    ["no draft, Next", [undefined, 2], 2],
    ["no draft can't pass 2", [undefined, 4], 2],
    ["fresh upload shows 3", ["DRAFT", 3], 3],
    ["resumed draft opens 4", ["DRAFT", null], 4],
    ["draft whose validation failed here stays on 5", ["DRAFT", 5], 5],
    ["draft can't jump to 6", ["DRAFT", 6], 4],
    ["validating is always 5", ["VALIDATING", 2], 5],
    ["resumed validated opens 6", ["VALIDATED", null], 6],
    ["validated during the visit stays on 5", ["VALIDATED", 5], 5],
    ["validated, Back to 4", ["VALIDATED", 4], 4],
    ["confirmed goes to the detail page", ["PENDING", 6], "detail"],
    ["finished goes to the detail page", ["COMPLETED", null], "detail"],
  ])("%s", (_, args, step) => expect(stepFor(...args)).toBe(step));
});

describe("applyTemplate", () => {
  const fields = [
    { key: "email", label: "Email address" },
    { key: "name", label: "Full name" },
    { key: "plan", label: "Plan tier" },
  ];
  const current = [
    { fieldKey: "email", sourceColumn: "E-mail", transforms: [{ type: "TRIM" as const }] },
    { fieldKey: "name", sourceColumn: null, transforms: [] },
    { fieldKey: "plan", sourceColumn: "Plan", transforms: [] },
  ];
  const template = {
    mappings: [
      { fieldKey: "email", sourceColumn: "Email", transforms: [{ type: "LOWERCASE" as const }] },
      { fieldKey: "name", sourceColumn: "Name", transforms: [] },
      { fieldKey: "gone", sourceColumn: "Plan", transforms: [] },
    ],
  };

  it("takes the template's column and transforms, drops columns missing from the file and keeps unmentioned fields", () => {
    const { mappings, dropped } = applyTemplate(current, template, fields, ["Email", "Plan"]);
    expect(mappings).toEqual([
      { fieldKey: "email", sourceColumn: "Email", transforms: [{ type: "LOWERCASE" }] },
      { fieldKey: "name", sourceColumn: null, transforms: [] },
      { fieldKey: "plan", sourceColumn: "Plan", transforms: [] },
    ]);
    expect(dropped).toEqual([{ label: "Full name", column: "Name" }]);
  });
});

describe("chainSummary", () => {
  it("joins labels and puts the date format in brackets", () => {
    expect(chainSummary([{ type: "TRIM" }, { type: "PARSE_DATE", format: "DD/MM/YYYY" }])).toBe("Trim spaces, Parse date (DD/MM/YYYY)");
    expect(chainSummary([])).toBe("No transforms");
  });
});

const field = (key: string, type: DatasetField["type"], required = false) => ({ key, label: key, type, required }) as DatasetField;

describe("startMapping", () => {
  const fields = [field("email", "EMAIL"), field("age", "NUMBER"), field("born", "DATE")];
  const imp = (config: Import["config"], suggestedConfig?: Import["suggestedConfig"]) =>
    ({ headers: ["Mail", "Years"], config, suggestedConfig }) as Import;
  const saved = { mappings: [{ fieldKey: "email", sourceColumn: "Mail", transforms: [] }, { fieldKey: "age", sourceColumn: "Gone", transforms: [] }] };
  const suggested = { mappings: [{ fieldKey: "email", sourceColumn: "Years", transforms: [{ type: "TRIM" as const }] }] };
  it.each<[string, Import, ReturnType<typeof startMapping>]>([
    [
      "saved config wins over the suggestion, a missing column becomes null, an unmapped field gets the default chain",
      imp(saved, suggested),
      [
        { fieldKey: "email", sourceColumn: "Mail", transforms: [] },
        { fieldKey: "age", sourceColumn: null, transforms: [] },
        { fieldKey: "born", sourceColumn: null, transforms: [{ type: "TRIM" }, { type: "PARSE_DATE", format: "YYYY-MM-DD" }] },
      ],
    ],
    [
      "suggestion when nothing is saved",
      imp(null, suggested),
      [
        { fieldKey: "email", sourceColumn: "Years", transforms: [{ type: "TRIM" }] },
        { fieldKey: "age", sourceColumn: null, transforms: [{ type: "TRIM" }, { type: "STRING_TO_NUMBER" }] },
        { fieldKey: "born", sourceColumn: null, transforms: [{ type: "TRIM" }, { type: "PARSE_DATE", format: "YYYY-MM-DD" }] },
      ],
    ],
  ])("%s", (_, draft, expected) => expect(startMapping(draft, fields)).toEqual(expected));
});

describe("mappingSchema", () => {
  const schema = mappingSchema([field("email", "EMAIL", true), field("age", "NUMBER")]);
  const values = (email: string | null, age: string | null) => ({
    mappings: [
      { fieldKey: "email", sourceColumn: email, transforms: [] },
      { fieldKey: "age", sourceColumn: age, transforms: [] },
    ],
  });
  it.each<[string, ReturnType<typeof values>, { path: PropertyKey[]; message: string }[]]>([
    ["all mapped", values("Mail", "Years"), []],
    ["optional field unmapped", values("Mail", null), []],
    ["required field unmapped", values(null, "Years"), [{ path: ["mappings", 0, "sourceColumn"], message: "Choose a column for this required field." }]],
  ])("%s", (_, input, issues) => {
    const r = schema.safeParse(input);
    expect(r.success ? [] : r.error.issues.map(({ path, message }) => ({ path, message }))).toEqual(issues);
  });
});
