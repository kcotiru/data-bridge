import { describe, expect, it } from "vitest";
import {
  addFieldState,
  changes,
  type Dataset,
  datasetFormSchema,
  type DatasetFormValues,
  detailsBody,
  draftConflict,
  fieldsBody,
  firstErrorMessage,
  lockOf,
  refreshDraft,
  rowControls,
  schemaLockCopy,
  serverErrors,
  STALE_COPY,
  staleError,
  toFormValues,
} from "./schema";
import { ApiError } from "../../lib/api";

describe("lockOf", () => {
  it.each<[boolean, boolean, string]>([
    // hasRecords, hasActiveImport, lock
    [false, false, "none"],
    [true, false, "records"],
    [false, true, "import"],
    [true, true, "import"],
  ])("records %s, import %s: %s", (hasRecords, hasActiveImport, lock) => {
    expect(lockOf({ hasRecords, hasActiveImport })).toBe(lock);
  });
});

// Brief section 3, locks table. true = an editable control (or a rendered Remove button), false = text.
describe("rowControls", () => {
  it.each([
    // lock, saved field, key, type, flags, remove
    ["none", true, true, true, true, true],
    ["none", false, true, true, true, true],
    ["records", true, false, false, false, false],
    ["records", false, true, true, false, true],
    ["import", true, false, false, false, false],
    ["import", false, false, false, false, true],
  ] as const)("%s lock, saved %s: key %s, type %s, flags %s, remove %s", (lock, saved, key, type, flags, remove) => {
    expect(rowControls(lock, saved)).toEqual({ key, type, flags, remove });
  });
});

describe("addFieldState", () => {
  it.each([
    ["none", 3, false, null],
    ["none", 100, true, "A dataset can have up to 100 fields."],
    ["records", 3, false, "New fields must be optional and not unique, because this dataset has records."],
    ["import", 3, true, "Fields can't be added until the imports listed above are done."],
  ] as const)("%s lock with %i fields: disabled %s", (lock, count, disabled, help) => {
    expect(addFieldState(lock, count)).toEqual({ disabled, help });
  });
});

describe("schemaLockCopy", () => {
  it.each([
    ["IMPORT_IN_PROGRESS", "An import started on this dataset while you were editing."],
    ["RECORDS_FIELD_DELETE", "This dataset now has records, so fields can't be removed."],
    ["RECORDS_FIELD_CHANGE", "This dataset now has records, so a field's key, type, required and unique settings can't change."],
    ["RECORDS_NEW_FIELD_RULES", "This dataset now has records, so new fields must be optional and not unique."],
  ])("%s", (reason, start) => {
    expect(schemaLockCopy({ reason })).toMatch(new RegExp(`^${start.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  });

  it.each([undefined, null, {}, { reason: "SOMETHING_NEW" }, { issues: [{ path: "", message: "x", code: "custom" }] }])("falls back for %j", (details) => {
    expect(schemaLockCopy(details)).toBe("The fields can't be changed right now. Discard your field changes to see what's locked.");
  });
});

describe("firstErrorMessage", () => {
  const m = (message: string) => ({ type: "x", message });

  it("reads name, then description, then rows in order (label before key), then the list", () => {
    const rows = [undefined, { key: m("row 1 key"), label: m("row 1 label") }, { label: m("row 2 label") }];
    const fields = Object.assign(rows, { root: m("Add at least one field.") });
    expect(firstErrorMessage({ name: m("name"), description: m("desc"), fields } as never)).toBe("name");
    expect(firstErrorMessage({ description: m("desc"), fields } as never)).toBe("desc");
    expect(firstErrorMessage({ fields } as never)).toBe("row 1 label");
    expect(firstErrorMessage({ fields: [{ key: m("row 0 key") }, { label: m("row 1 label") }] } as never)).toBe("row 0 key");
    expect(firstErrorMessage({ fields: { root: m("Add at least one field.") } } as never)).toBe("Add at least one field.");
    expect(firstErrorMessage({})).toBeUndefined();
  });
});

describe("datasetFormSchema", () => {
  const row = (key: string, label = "Label") => ({ fieldId: null, label, key, type: "STRING" as const, required: false, unique: false });
  const issues = (values: DatasetFormValues) => {
    const result = datasetFormSchema.safeParse(values);
    return result.success ? [] : result.error.issues.map((i) => [i.path.join("."), i.message]);
  };

  it("marks every row that shares a key, even while another row is invalid", () => {
    expect(issues({ name: "Customers", description: "", fields: [row("email"), row("email"), row("x", "")] })).toEqual([
      ["fields.2.label", "Enter a label."],
      ["fields.0.key", "Another field already uses this key."],
      ["fields.1.key", "Another field already uses this key."],
    ]);
  });

  it.each<[string, string]>([
    ["", "Enter a key."],
    ["Email", "Use lowercase letters, numbers and underscores, and start with a letter."],
    ["1abc", "Use lowercase letters, numbers and underscores, and start with a letter."],
    ["a".repeat(64), "Use at most 63 characters."],
  ])("key %j: %s", (key, message) => {
    expect(issues({ name: "Customers", description: "", fields: [row(key)] })[0]).toEqual(["fields.0.key", message]);
  });

  it("needs at least one field", () => {
    expect(issues({ name: "Customers", description: "", fields: [] })).toEqual([["fields", "Add at least one field."]]);
  });
});

describe("serverErrors", () => {
  it("maps name, description and row paths to the client copy", () => {
    expect(
      serverErrors({
        issues: [
          { path: "name", message: "x", code: "too_big" },
          { path: "fields.3.key", message: "x", code: "invalid_format" },
          { path: "fields.0.label", message: "x", code: "too_small" },
        ],
      }),
    ).toEqual({
      fields: [
        ["name", "Name can be up to 100 characters."],
        ["fields.3.key", "Use lowercase letters, numbers and underscores, and start with a letter."],
        ["fields.0.label", "Enter a label."],
      ],
      other: false,
    });
  });

  it("flags any other path for the Alert", () => {
    expect(serverErrors({ issues: [{ path: "fields", message: "x", code: "custom" }] })).toEqual({ fields: [], other: true });
    expect(serverErrors({ issues: [{ path: "fields.x.key", message: "x", code: "custom" }] })).toEqual({ fields: [], other: true });
  });

  it("has no field errors for a reason-only 400", () => {
    expect(serverErrors({ reason: "UNKNOWN_FIELD_ID" })).toEqual({ fields: [], other: false });
  });
});

const dataset = (over: Partial<Dataset> = {}): Dataset => ({
  id: "d1",
  name: "Customers",
  description: null,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  version: 0,
  recordCount: 0,
  fields: [
    { id: "f1", key: "email", label: "Email", type: "EMAIL", required: true, unique: true, position: 0 },
    { id: "f2", key: "name", label: "Name", type: "STRING", required: false, unique: false, position: 1 },
  ],
  locked: { hasRecords: false, hasActiveImport: false, activeImports: [] },
  ...over,
});

describe("toFormValues and fieldsBody", () => {
  it("keeps the saved id as fieldId and sends it back as id, in array order", () => {
    const values = toFormValues(dataset());
    expect(values).toEqual({
      name: "Customers",
      description: "",
      fields: [
        { fieldId: "f1", key: "email", label: "Email", type: "EMAIL", required: true, unique: true },
        { fieldId: "f2", key: "name", label: "Name", type: "STRING", required: false, unique: false },
      ],
    });
    const body = fieldsBody([values.fields[1], { ...values.fields[0], fieldId: null, key: "new_one" }]);
    expect(body).toEqual([
      { id: "f2", key: "name", label: "Name", type: "STRING", required: false, unique: false },
      { key: "new_one", label: "Email", type: "EMAIL", required: true, unique: true },
    ]);
    expect(body[1]).not.toHaveProperty("id");
  });
});

describe("detailsBody", () => {
  const base = toFormValues(dataset());

  it("sends only the edited details, with the version the edit is based on", () => {
    const raw = { ...base, name: " Clients " };
    expect(detailsBody(raw, { ...raw, name: "Clients" }, base, 4)).toEqual({ name: "Clients", version: 4 });
  });

  it("sends a cleared description as null", () => {
    const raw = { ...base, description: "" };
    expect(detailsBody(raw, raw, { ...base, description: "Old" }, 0)).toEqual({ description: null, version: 0 });
  });
});

describe("draftConflict", () => {
  const saved = toFormValues(dataset());
  const relabel = (v: DatasetFormValues, label: string) => ({ ...v, fields: v.fields.map((f, i) => (i === 0 ? { ...f, label } : f)) });

  it("flags a part both sides changed to different values", () => {
    expect(draftConflict({ ...saved, name: "Mine" }, saved, { ...saved, name: "Theirs" })).toBe(true);
    expect(draftConflict({ ...saved, description: "Mine" }, saved, { ...saved, description: "Theirs" })).toBe(true);
    expect(draftConflict(relabel(saved, "Mine"), saved, relabel(saved, "Theirs"))).toBe(true);
  });

  it("is quiet when the sides changed different parts", () => {
    expect(draftConflict({ ...saved, name: "Mine" }, saved, { ...saved, description: "Theirs" })).toBe(false);
    expect(draftConflict(relabel(saved, "Mine"), saved, { ...saved, name: "Theirs" })).toBe(false);
  });

  it("is quiet when both sides made the same change", () => {
    expect(draftConflict({ ...saved, name: "Same" }, saved, { ...saved, name: "Same" })).toBe(false);
  });
});

describe("staleError", () => {
  it("offers Reload for a 409 STALE_DATASET", () => {
    expect(staleError(new ApiError(409, "STALE_DATASET", "x"))).toEqual({ message: STALE_COPY, reload: true });
    expect(STALE_COPY).toBe("Someone else saved changes to this dataset.");
  });

  it("keeps the partial-save prefix", () => {
    expect(staleError(new ApiError(409, "STALE_DATASET", "x"), "The fields were saved. ")?.message).toBe(
      "The fields were saved. Someone else saved changes to this dataset.",
    );
  });

  it("is null for any other error", () => {
    expect(staleError(new ApiError(409, "SCHEMA_LOCKED", "x"))).toBeNull();
    expect(staleError(new Error("x"))).toBeNull();
  });
});

describe("changes", () => {
  const base = toFormValues(dataset());

  it("is clean for an identical draft", () => {
    expect(changes(structuredClone(base), base)).toEqual({ details: false, fields: false, dirty: false });
  });

  it("tells details from fields", () => {
    expect(changes({ ...base, description: "x" }, base)).toEqual({ details: true, fields: false, dirty: true });
    expect(changes({ ...base, fields: [base.fields[1], base.fields[0]] }, base)).toEqual({ details: false, fields: true, dirty: true });
  });

  it.each([
    ["a relabel", { label: "E-mail" }],
    ["a flag", { unique: false }],
    ["a type", { type: "STRING" as const }],
  ])("counts %s as a field change", (_, patch) => {
    expect(changes({ ...base, fields: [{ ...base.fields[0], ...patch }, base.fields[1]] }, base).fields).toBe(true);
  });

  it("counts an added or removed row", () => {
    expect(changes({ ...base, fields: base.fields.slice(0, 1) }, base).fields).toBe(true);
    expect(changes({ ...base, fields: [...base.fields, { ...base.fields[1], fieldId: null, key: "x" }] }, base).fields).toBe(true);
  });
});

describe("refreshDraft", () => {
  const saved = toFormValues(dataset());
  // Someone else added a field and renamed the dataset meanwhile.
  const next = toFormValues(
    dataset({
      name: "Customers EU",
      fields: [...dataset().fields, { id: "f3", key: "city", label: "City", type: "STRING", required: false, unique: false, position: 2 }],
    }),
  );

  it("takes the server's fields and name when only the description was edited", () => {
    const draft = { ...saved, description: "Mine" };
    expect(refreshDraft(draft, saved, next)).toEqual({ name: "Customers EU", description: "Mine", fields: next.fields });
  });

  it("takes the server's details when only the fields were edited", () => {
    const draft = { ...saved, fields: [{ ...saved.fields[0], label: "E-mail" }, saved.fields[1]] };
    expect(refreshDraft(draft, saved, next)).toEqual({ name: "Customers EU", description: "", fields: draft.fields });
  });

  it("keeps both when both were edited, and is the server's values when nothing was", () => {
    const draft = { name: "Mine", description: "", fields: saved.fields.slice(0, 1) };
    expect(refreshDraft(draft, saved, next)).toEqual(draft);
    expect(refreshDraft(structuredClone(saved), saved, next)).toEqual(next);
  });
});
