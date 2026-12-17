import { applyTransform } from "./transforms";
import type { FieldDef, ImportConfig, RowError, RowResult, Value } from "./types";
import { validateValue } from "./validate";

/**
 * Map, transform, then type-check one CSV row. At most one error per field.
 * Field keys come from users (any `^[a-z][a-z0-9_]*$`, `constructor` included), so every
 * lookup is a Map and `values` has no prototype.
 */
export function processRow(cells: string[], rowNumber: number, headers: string[], config: ImportConfig, fields: FieldDef[]): RowResult {
  const values: Record<string, Value> = Object.create(null);
  if (cells.length !== headers.length) {
    const message = `expected ${headers.length} columns but found ${cells.length}`;
    return { values, errors: [{ rowNumber, sourceColumn: null, fieldKey: null, errorType: "MALFORMED_ROW", message }] };
  }

  const column = new Map(headers.map((h, i) => [h, i]));
  const mapping = new Map(config.mappings.map((m) => [m.fieldKey, m]));
  const errors: RowError[] = [];

  for (const field of fields) {
    const m = mapping.get(field.key);
    const sourceColumn = m?.sourceColumn ?? null;
    const i = sourceColumn === null ? undefined : column.get(sourceColumn);
    let v: Value = i === undefined ? null : cells[i];
    let failed: RowError | null = null;

    for (const t of i === undefined ? [] : (m?.transforms ?? [])) {
      const r = applyTransform(t, v);
      if (!r.ok) {
        failed = { rowNumber, sourceColumn, fieldKey: field.key, errorType: r.errorType, message: r.reason };
        break;
      }
      v = r.value;
    }
    if (!failed) {
      const r = validateValue(field, v);
      if (r.ok) values[field.key] = r.value;
      else failed = { rowNumber, sourceColumn, fieldKey: field.key, errorType: r.errorType, message: r.reason };
    }
    if (failed) errors.push(failed);
  }
  return { values, errors };
}

/** `Row 14, column "E-mail": "bob@" is not a valid email address.` */
export function formatError(e: RowError): string {
  const where = e.sourceColumn !== null ? `, column "${e.sourceColumn}"` : e.fieldKey !== null ? `, field "${e.fieldKey}"` : "";
  return `Row ${e.rowNumber}${where}: ${e.message}.`;
}
