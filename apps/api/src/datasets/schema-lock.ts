import type { DatasetField, FieldType } from "../generated/prisma/client";

// A field as sent by the client. id = an existing field; no id = a new field. position = array index.
export type FieldInput = { id?: string; key: string; label: string; type: FieldType; required: boolean; unique: boolean };

export type SchemaState = { hasRecords: boolean; hasActiveImport: boolean };

export type SchemaLockCode = "IMPORT_IN_PROGRESS" | "RECORDS_FIELD_DELETE" | "RECORDS_FIELD_CHANGE" | "RECORDS_NEW_FIELD_RULES";

// Spec section 7 "Schema edits": the strictest lock that applies wins. Labels and order are always
// free. Ids in next must belong to current (the caller checks that first).
export function checkSchemaChange(
  current: DatasetField[],
  next: FieldInput[],
  state: SchemaState,
): { ok: true } | { ok: false; code: SchemaLockCode; reason: string } {
  const byId = new Map(current.map((f) => [f.id, f]));
  const kept = new Set(next.flatMap((f) => (f.id ? [f.id] : [])));
  const added = next.filter((f) => !f.id);
  const removed = current.some((f) => !kept.has(f.id));
  const changed = next.some((f) => {
    const c = f.id && byId.get(f.id);
    return c && (c.key !== f.key || c.type !== f.type || c.required !== f.required || c.unique !== f.unique);
  });

  if (state.hasActiveImport && (added.length > 0 || removed || changed)) {
    return { ok: false, code: "IMPORT_IN_PROGRESS", reason: "An import is in progress on this dataset: only field labels and order can change" };
  }
  if (state.hasRecords) {
    if (removed) return { ok: false, code: "RECORDS_FIELD_DELETE", reason: "This dataset has records: fields cannot be deleted" };
    if (changed) return { ok: false, code: "RECORDS_FIELD_CHANGE", reason: "This dataset has records: a field's key, type, required or unique flag cannot change" };
    if (added.some((f) => f.required || f.unique)) {
      return { ok: false, code: "RECORDS_NEW_FIELD_RULES", reason: "This dataset has records: new fields must be optional and not unique" };
    }
  }
  return { ok: true };
}
