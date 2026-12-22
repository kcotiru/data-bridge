// Pure dataset form logic (brief sections 2 and 3), kept free of React so vitest can run it.
import type { FieldErrors } from "react-hook-form";
import { z } from "zod/mini";
import { isApiError } from "../../lib/api"; // relative: vitest has no "@/" alias
import type { FieldType } from "../../lib/field-types";
import type { ImportStatus } from "../imports/import-status-badge";

export type DatasetField = { id: string; key: string; label: string; type: FieldType; required: boolean; unique: boolean; position: number };
export type ActiveImport = { id: string; status: ImportStatus; fileName: string; createdAt: string };
export type Locked = { hasRecords: boolean; hasActiveImport: boolean };
export type Dataset = {
  id: string;
  name: string;
  description: string | null;
  /** Bumped by every PATCH and fields PUT; both send back the one they're based on (409 STALE_DATASET if it moved). */
  version: number;
  createdAt: string;
  updatedAt: string;
  recordCount: number;
  fields: DatasetField[];
  locked: Locked & { activeImports: ActiveImport[] };
};
export type DatasetSummary = { id: string; name: string; description: string | null; recordCount: number; updatedAt: string; fieldCount: number };

const KEY_PATTERN = "Use lowercase letters, numbers and underscores, and start with a letter.";
// Client copy by zod issue code, also used for the server's 400 issues.
const copy = {
  name: (code: string) => (code === "too_big" ? "Name can be up to 100 characters." : "Enter a name."),
  description: () => "Description can be up to 1,000 characters.",
  label: (code: string) => (code === "too_big" ? "Use at most 100 characters." : "Enter a label."),
  key: (code: string) => (code === "too_small" ? "Enter a key." : code === "too_big" ? "Use at most 63 characters." : KEY_PATTERN),
};
export const DUPLICATE_KEY = "Another field already uses this key.";

const fieldRow = z.object({
  /** The saved field's id; null for a row added in this session. Not `id`: useFieldArray writes its own. */
  fieldId: z.nullable(z.string()),
  label: z.string().check(z.trim(), z.minLength(1, copy.label("too_small")), z.maxLength(100, copy.label("too_big"))),
  key: z.string().check(z.minLength(1, copy.key("too_small")), z.maxLength(63, copy.key("too_big")), z.regex(/^[a-z][a-z0-9_]*$/, KEY_PATTERN)),
  type: z.enum(["STRING", "NUMBER", "EMAIL", "DATE", "BOOLEAN"]),
  required: z.boolean(),
  unique: z.boolean(),
});

export const datasetFormSchema = z.object({
  name: z.string().check(z.trim(), z.minLength(1, copy.name("too_small")), z.maxLength(100, copy.name("too_big"))),
  description: z.string().check(z.trim(), z.maxLength(1000, copy.description())),
  fields: z.array(fieldRow).check(
    z.minLength(1, "Add at least one field."),
    z.superRefine(
      (rows: z.infer<typeof fieldRow>[], ctx) => {
        const seen = new Map<string, number>();
        for (const { key } of rows) if (key) seen.set(key, (seen.get(key) ?? 0) + 1);
        rows.forEach(({ key }, i) => {
          if ((seen.get(key) ?? 0) > 1) ctx.addIssue({ code: "custom", path: [i, "key"], message: DUPLICATE_KEY });
        });
      },
      // Run even while another row is invalid, so every duplicate shows on the first submit.
      { when: () => true },
    ),
  ),
});
export type DatasetFormValues = z.infer<typeof datasetFormSchema>;
export type FieldRow = DatasetFormValues["fields"][number];

export const blankRow = (): FieldRow => ({ fieldId: null, label: "", key: "", type: "STRING", required: false, unique: false });
export const blankForm = (): DatasetFormValues => ({ name: "", description: "", fields: [blankRow()] });
export const toFormValues = (ds: Dataset): DatasetFormValues => ({
  name: ds.name,
  description: ds.description ?? "",
  fields: ds.fields.map(({ id, key, label, type, required, unique }) => ({ fieldId: id, label, key, type, required, unique })),
});
/** The PUT/POST field list: array order is the position, `id` only on saved fields. */
export const fieldsBody = (rows: FieldRow[]) =>
  rows.map(({ fieldId, ...f }) => (fieldId ? { id: fieldId, ...f } : f));

/** The PATCH body: only the edited details (`raw` against `base`, values from the parsed `v`), plus the version they're based on. */
export function detailsBody(raw: DatasetFormValues, v: DatasetFormValues, base: DatasetFormValues, version: number) {
  const body: { name?: string; description?: string | null; version: number } = { version };
  if (raw.name !== base.name) body.name = v.name;
  if (raw.description !== base.description) body.description = v.description || null;
  return body;
}

export const STALE_COPY = "Someone else saved changes to this dataset.";
/** A save based on an older version of the dataset: the Alert offers Reload (refreshDraft) instead of the generic copy. */
export const staleError = (err: unknown, prefix = "") =>
  isApiError(err, 409, "STALE_DATASET") ? { message: prefix + STALE_COPY, reload: true as const } : null;

const sameRow = (a: FieldRow, b: FieldRow) =>
  a.fieldId === b.fieldId && a.label === b.label && a.key === b.key && a.type === b.type && a.required === b.required && a.unique === b.unique;
/** What differs from the saved baseline: decides the dirty state and which of PUT and PATCH a save sends. */
export function changes(values: DatasetFormValues, base: DatasetFormValues) {
  const details = values.name !== base.name || values.description !== base.description;
  const fields = values.fields.length !== base.fields.length || values.fields.some((f, i) => !sameRow(f, base.fields[i]));
  return { details, fields, dirty: details || fields };
}

/**
 * A refetch under a dirty draft (brief: keepDirtyValues). `next` becomes the baseline; each part the
 * user hasn't edited (name, description, fields) takes the server's values, so a save never sends a stale part.
 */
export function refreshDraft(current: DatasetFormValues, saved: DatasetFormValues, next: DatasetFormValues): DatasetFormValues {
  // Name and description per key, as the PATCH sends them: editing one must not revert the other.
  return {
    name: current.name !== saved.name ? current.name : next.name,
    description: current.description !== saved.description ? current.description : next.description,
    fields: changes(current, saved).fields ? current.fields : next.fields,
  };
}

/**
 * A part (name, description, fields) that both the draft and an incoming refetch changed from the saved
 * baseline, to different values. refreshDraft keeps the draft's, so a save would overwrite the other edit.
 */
export function draftConflict(current: DatasetFormValues, saved: DatasetFormValues, next: DatasetFormValues): boolean {
  const both = (k: "name" | "description") => current[k] !== saved[k] && next[k] !== saved[k] && next[k] !== current[k];
  return both("name") || both("description") || (changes(current, saved).fields && changes(next, saved).fields && changes(next, current).fields);
}

export type Lock = "none" | "records" | "import";
/** The strictest lock wins: an active import, then records. */
export const lockOf = (l: Locked): Lock => (l.hasActiveImport ? "import" : l.hasRecords ? "records" : "none");

/**
 * Brief section 3, locks table: which parts of a row stay controls (true) or turn into text (false),
 * and whether Remove renders. Label and order are always free. A new row under the records lock keeps
 * its key and type but not its flags (new fields must be optional and not unique); under the import
 * lock only rows added before it arrived exist, and they keep Remove so they can be taken out.
 */
export function rowControls(lock: Lock, saved: boolean) {
  if (lock === "none") return { key: true, type: true, flags: true, remove: true };
  if (saved) return { key: false, type: false, flags: false, remove: false };
  const records = lock === "records";
  return { key: records, type: records, flags: false, remove: true };
}

export function addFieldState(lock: Lock, count: number): { disabled: boolean; help: string | null } {
  if (lock === "import") return { disabled: true, help: "Fields can't be added until the imports listed above are done." };
  if (count >= 100) return { disabled: true, help: "A dataset can have up to 100 fields." };
  return { disabled: false, help: lock === "records" ? "New fields must be optional and not unique, because this dataset has records." : null };
}

const lockCopy: Record<string, string> = {
  IMPORT_IN_PROGRESS:
    "An import started on this dataset while you were editing. Only field labels and field order can change until it's done; the imports holding the lock are listed at the top.",
  RECORDS_FIELD_DELETE: "This dataset now has records, so fields can't be removed.",
  RECORDS_FIELD_CHANGE: "This dataset now has records, so a field's key, type, required and unique settings can't change.",
  RECORDS_NEW_FIELD_RULES: "This dataset now has records, so new fields must be optional and not unique.",
};
/** SCHEMA_LOCKED copy, keyed on `details.reason` (never the message). */
export function schemaLockCopy(details: unknown): string {
  const reason = (details as { reason?: unknown } | null | undefined)?.reason;
  return (typeof reason === "string" && Object.hasOwn(lockCopy, reason) && lockCopy[reason]) ||
    "The fields can't be changed right now. Discard your field changes to see what's locked.";
}

/**
 * The message to announce on an invalid submit. useInvalidSubmitStatus only reads top-level errors;
 * row errors are nested. Order: name, description, each row (label before key), then the list itself.
 */
export function firstErrorMessage(errors: FieldErrors<DatasetFormValues>): string | undefined {
  if (errors.name?.message) return errors.name.message;
  if (errors.description?.message) return errors.description.message;
  const rows = errors.fields;
  if (Array.isArray(rows)) {
    for (let i = 0; i < rows.length; i++) {
      const message = rows[i]?.label?.message ?? rows[i]?.key?.message;
      if (message) return message;
    }
  }
  return rows?.root?.message ?? rows?.message;
}

export type ErrorPath = "name" | "description" | `fields.${number}.key` | `fields.${number}.label`;
/**
 * A 400's zod issues (`details.issues`, dotted paths like "fields.0.key") as form errors. `other`: a path the
 * form can't show (duplicate keys, count), for the Alert. A `{ reason }` 400 has no issues.
 */
export function serverErrors(details: unknown): { fields: [ErrorPath, string][]; other: boolean } {
  const fields: [ErrorPath, string][] = [];
  let other = false;
  const issues = (details as { issues?: unknown } | null | undefined)?.issues;
  for (const issue of Array.isArray(issues) ? (issues as { path?: string; code?: string }[]) : []) {
    const parts = String(issue.path ?? "").split(".");
    const [a, i, b] = parts;
    const code = issue.code ?? "";
    if ((a === "name" || a === "description") && parts.length === 1) fields.push([a, copy[a](code)]);
    else if (a === "fields" && /^\d+$/.test(i) && (b === "key" || b === "label") && parts.length === 3) fields.push([`fields.${Number(i)}.${b}`, copy[b](code)]);
    else other = true;
  }
  return { fields, other };
}
