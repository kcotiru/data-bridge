import { describe, expect, it } from "vitest";
import type { DatasetField } from "../generated/prisma/client";
import { checkSchemaChange, type FieldInput } from "./schema-lock";

const current: DatasetField[] = [
  { id: "f1", datasetId: "d", key: "email", label: "Email", type: "EMAIL", required: true, unique: true, position: 0 },
  { id: "f2", datasetId: "d", key: "age", label: "Age", type: "NUMBER", required: false, unique: false, position: 1 },
];
// The current schema as input: every field keeps its id and properties.
const same = (): FieldInput[] => current.map(({ id, key, label, type, required, unique }) => ({ id, key, label, type, required, unique }));
const added = (o: Partial<FieldInput> = {}): FieldInput => ({ key: "city", label: "City", type: "STRING", required: false, unique: false, ...o });
const edit = (i: number, o: Partial<FieldInput>) => same().map((f, j) => (j === i ? { ...f, ...o } : f));

const free = { hasRecords: false, hasActiveImport: false };
const records = { hasRecords: true, hasActiveImport: false };
const active = { hasRecords: false, hasActiveImport: true };
const both = { hasRecords: true, hasActiveImport: true };

describe("checkSchemaChange", () => {
  describe("no records and no active import", () => {
    it("allows a type change", () => expect(checkSchemaChange(current, edit(1, { type: "STRING" }), free)).toEqual({ ok: true }));
    it("allows deleting a field", () => expect(checkSchemaChange(current, same().slice(0, 1), free)).toEqual({ ok: true }));
    it("allows a key change and adding a required unique field", () =>
      expect(checkSchemaChange(current, [...edit(1, { key: "years" }), added({ required: true, unique: true })], free)).toEqual({ ok: true }));
  });

  describe("active import: only labels and order", () => {
    const rejected: [string, FieldInput[]][] = [
      ["adding a field", [...same(), added()]],
      ["a type change", edit(1, { type: "STRING" })],
      ["a required flip", edit(1, { required: true })],
      ["a unique flip", edit(1, { unique: true })],
      ["a key change", edit(1, { key: "years" })],
      ["deleting a field", same().slice(0, 1)],
    ];
    it.each(rejected)("rejects %s", (_, next) =>
      expect(checkSchemaChange(current, next, active)).toMatchObject({ ok: false, code: "IMPORT_IN_PROGRESS", reason: expect.stringMatching(/import/) }));
    it("wins over the records lock: adding an optional field is still rejected", () =>
      expect(checkSchemaChange(current, [...same(), added()], both)).toMatchObject({ ok: false, code: "IMPORT_IN_PROGRESS" }));
  });

  describe("dataset has records", () => {
    it("allows adding an optional non-unique field", () =>
      expect(checkSchemaChange(current, [...same(), added()], records)).toEqual({ ok: true }));
    const rejected: [string, FieldInput[], string][] = [
      ["adding a required field", [...same(), added({ required: true })], "RECORDS_NEW_FIELD_RULES"],
      ["adding a unique field", [...same(), added({ unique: true })], "RECORDS_NEW_FIELD_RULES"],
      ["a type change", edit(1, { type: "STRING" }), "RECORDS_FIELD_CHANGE"],
      ["a required flip", edit(0, { required: false }), "RECORDS_FIELD_CHANGE"],
      ["a unique flip", edit(0, { unique: false }), "RECORDS_FIELD_CHANGE"],
      ["a key change", edit(1, { key: "years" }), "RECORDS_FIELD_CHANGE"],
      ["deleting a field", same().slice(0, 1), "RECORDS_FIELD_DELETE"],
    ];
    it.each(rejected)("rejects %s", (_, next, code) =>
      expect(checkSchemaChange(current, next, records)).toMatchObject({ ok: false, code, reason: expect.stringMatching(/records/) }));
  });

  describe.each([
    ["free", free],
    ["records", records],
    ["active", active],
    ["both", both],
  ])("relabel and reorder (%s)", (_, state) => {
    it("allows both", () => {
      const next = edit(0, { label: "E-mail" }).reverse();
      expect(checkSchemaChange(current, next, state)).toEqual({ ok: true });
    });
  });
});
