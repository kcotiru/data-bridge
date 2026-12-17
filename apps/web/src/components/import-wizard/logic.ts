// Pure wizard logic (brief section 1), free of React so vitest can run it.
import { z } from "zod/mini";
import type { DatasetField } from "@/components/datasets/schema";
import type { ImportStatus } from "@/components/imports/import-status-badge";
import type { FieldMapping, Import, ImportConfig } from "@/components/imports/use-import";
import { defaultChain } from "./transforms";

export type Step = 1 | 2 | 3 | 4 | 5 | 6;
export const STEPS = ["Dataset", "Upload", "Preview", "Map and transform", "Validate", "Review and confirm"] as const;

/** Matches the API's default IMPORT_MAX_FILE_BYTES; the server stays the authority. */
export const MAX_FILE_BYTES = 20_971_520;

/** The client checks before an upload, in the brief's order; null when the file can go. */
export function fileProblem(files: { name: string; size: number }[]): string | null {
  if (files.length !== 1) return "Drop one file at a time.";
  const [f] = files;
  if (!f.name.toLowerCase().endsWith(".csv")) return "Choose a file that ends in .csv.";
  if (f.size === 0) return "This file is empty.";
  if (f.size > MAX_FILE_BYTES) return "This file is larger than 20 MB. Split it into smaller files and import each one.";
  return null;
}

/**
 * The step comes from the draft's status; `local` (the user's last Next, Back or action) only picks
 * between steps that share a status. "detail": a confirmed import belongs on its detail page.
 */
export function stepFor(status: ImportStatus | undefined, local: Step | null): Step | "detail" {
  if (!status) return local !== null && local >= 2 ? 2 : 1;
  if (status === "DRAFT") return local !== null && local <= 5 ? local : 4;
  if (status === "VALIDATING") return 5;
  if (status === "VALIDATED") return local ?? 6;
  return "detail";
}

export type MappingValues = { mappings: FieldMapping[] };

/** Every required field needs a column (the transforms are checked by the API). */
export const mappingSchema = (fields: DatasetField[]) =>
  z
    .object({ mappings: z.array(z.object({ fieldKey: z.string(), sourceColumn: z.nullable(z.string()), transforms: z.array(z.any()) })) })
    .check(
      z.superRefine((v, ctx) =>
        v.mappings.forEach((m, i) => {
          if (fields[i]?.required && m.sourceColumn === null) {
            ctx.addIssue({ code: "custom", path: ["mappings", i, "sourceColumn"], message: "Choose a column for this required field." });
          }
        }),
      ),
    ) as z.ZodMiniType<MappingValues, MappingValues>;

/** One mapping per field in field order: the saved config, else the suggestion, else unmapped with the type's default chain. */
export function startMapping(imp: Import, fields: DatasetField[]): FieldMapping[] {
  const from = imp.config ?? imp.suggestedConfig;
  const byKey = new Map(from?.mappings.map((m) => [m.fieldKey, m]));
  const headers = new Set(imp.headers);
  return fields.map((f) => {
    const m = byKey.get(f.key);
    return m
      ? { fieldKey: f.key, sourceColumn: m.sourceColumn !== null && headers.has(m.sourceColumn) ? m.sourceColumn : null, transforms: m.transforms }
      : { fieldKey: f.key, sourceColumn: null, transforms: defaultChain(f.type) };
  });
}

/**
 * A template over the current mapping: a field the template maps takes its column and transforms, a column
 * this file lacks becomes unmapped (and is reported), template keys the dataset lacks are ignored, and
 * fields the template doesn't mention keep their mapping.
 */
export function applyTemplate(current: FieldMapping[], template: ImportConfig, fields: { key: string; label: string }[], headers: string[]) {
  const byKey = new Map(template.mappings.map((m) => [m.fieldKey, m]));
  const columns = new Set(headers);
  const dropped: { label: string; column: string }[] = [];
  const mappings = current.map((cur, i) => {
    const t = byKey.get(cur.fieldKey);
    if (!t) return cur;
    const missing = t.sourceColumn !== null && !columns.has(t.sourceColumn);
    if (missing) dropped.push({ label: fields[i].label, column: t.sourceColumn! });
    return { fieldKey: cur.fieldKey, sourceColumn: missing ? null : t.sourceColumn, transforms: t.transforms };
  });
  return { mappings, dropped };
}

export const sameMappings = (a: FieldMapping[], b: FieldMapping[]) => JSON.stringify(a) === JSON.stringify(b);
