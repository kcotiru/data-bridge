// Pure pipeline types. No Nest or Prisma imports in this folder.
// FieldType and ErrorType mirror the Prisma enums of the same name in prisma/schema.prisma.

export type FieldType = "STRING" | "NUMBER" | "EMAIL" | "DATE" | "BOOLEAN";

export type ErrorType =
  | "REQUIRED_MISSING"
  | "INVALID_EMAIL"
  | "INVALID_NUMBER"
  | "INVALID_DATE"
  | "INVALID_BOOLEAN"
  | "TYPE_MISMATCH"
  | "DUPLICATE_IN_FILE"
  | "UNIQUE_VIOLATION"
  | "MALFORMED_ROW";

export type DateFormat = "YYYY-MM-DD" | "MM/DD/YYYY" | "DD/MM/YYYY" | "DD-MM-YYYY" | "YYYY/MM/DD";

export type Transform =
  | { type: "TRIM" | "LOWERCASE" | "UPPERCASE" | "STRING_TO_NUMBER" | "STRING_TO_BOOLEAN" }
  | { type: "PARSE_DATE"; format: DateFormat };

export type FieldMapping = { fieldKey: string; sourceColumn: string | null; transforms: Transform[] };
export type ImportConfig = { mappings: FieldMapping[] };
export type FieldDef = { id: string; key: string; label: string; type: FieldType; required: boolean; unique: boolean };
export type Value = string | number | boolean | null;

/** `message` is the reason only; formatError adds the row and column. */
export type RowError = {
  rowNumber: number;
  sourceColumn: string | null;
  fieldKey: string | null;
  errorType: ErrorType;
  message: string;
};
export type RowResult = { values: Record<string, Value>; errors: RowError[] };

/** Outcome of one transform or of the type check. */
export type StepResult = { ok: true; value: Value } | { ok: false; errorType: ErrorType; reason: string };
