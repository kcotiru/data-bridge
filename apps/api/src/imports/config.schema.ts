import { z } from "zod";
import type { FieldDef, ImportConfig } from "../pipeline/types";

const NUL = String.fromCharCode(0);
// With the u flag \p{Cs} matches only unpaired surrogates: the same test as String#isWellFormed (ES2024, not in our TS lib).
const LONE_SURROGATE = /\p{Cs}/u;
/** Postgres rejects NUL in text and lone surrogates in JSONB (a 500), so user text is checked at the boundary. */
export const wellFormed = (s: string) => !s.includes(NUL) && !LONE_SURROGATE.test(s);

// Bounds at the trust boundary: 100 mappings x 10 transforms, names no longer than a header can be.
const name = z.string().min(1).max(200).refine(wellFormed, "Must be valid text without NUL characters");
const transform = z.discriminatedUnion("type", [
  z.strictObject({ type: z.enum(["TRIM", "LOWERCASE", "UPPERCASE", "STRING_TO_NUMBER", "STRING_TO_BOOLEAN"]) }),
  z.strictObject({ type: z.literal("PARSE_DATE"), format: z.enum(["YYYY-MM-DD", "MM/DD/YYYY", "DD/MM/YYYY", "DD-MM-YYYY", "YYYY/MM/DD"]) }),
]);
export const importConfigSchema: z.ZodType<ImportConfig> = z.strictObject({
  mappings: z.array(z.strictObject({ fieldKey: name, sourceColumn: name.nullable(), transforms: z.array(transform).max(10) })).max(100),
});

/**
 * Problems that make a config unusable for this file and dataset; empty means ok.
 * Keys and headers are untrusted (`constructor` is a valid key), so lookups are Maps and Sets only.
 */
export function validateConfig(config: ImportConfig, headers: string[], fields: FieldDef[]): string[] {
  const problems: string[] = [];
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const columns = new Set(headers);
  const seen = new Set<string>();
  const mapped = new Set<string>();
  for (const m of config.mappings) {
    if (!byKey.has(m.fieldKey)) problems.push(`Unknown field "${m.fieldKey}"`);
    else if (seen.has(m.fieldKey)) problems.push(`Field "${m.fieldKey}" is mapped more than once`);
    seen.add(m.fieldKey);
    if (m.sourceColumn === null) continue;
    mapped.add(m.fieldKey); // a missing column is reported as missing, not also as unmapped
    if (!columns.has(m.sourceColumn)) problems.push(`Column "${m.sourceColumn}" for field "${m.fieldKey}" is not in the file`);
  }
  for (const f of fields) if (f.required && !mapped.has(f.key)) problems.push(`Required field "${f.key}" is not mapped`);
  return problems;
}
