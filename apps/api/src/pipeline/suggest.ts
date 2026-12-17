import { defaultTransforms } from "./transforms";
import type { FieldDef, FieldMapping } from "./types";

const norm = (s: string) => s.toLowerCase().replace(/[\s_-]/g, "");

/**
 * One mapping per field; a header matches a field key or label after normalizing and is used at most once.
 * Key matches are taken first across all fields, then label matches, so a key match is never lost to a label.
 */
export function suggestMappings(headers: string[], fields: FieldDef[]): FieldMapping[] {
  const used = new Set<string>();
  const picked = new Map<FieldDef, string>();
  for (const by of ["key", "label"] as const) {
    for (const f of fields) {
      if (picked.has(f)) continue;
      const h = headers.find((h) => !used.has(h) && norm(h) === norm(f[by]));
      if (h !== undefined) {
        used.add(h);
        picked.set(f, h);
      }
    }
  }
  return fields.map((f) => ({ fieldKey: f.key, sourceColumn: picked.get(f) ?? null, transforms: defaultTransforms(f.type) }));
}
