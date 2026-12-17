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

/** Design-system section 7 labels, in section 7 order (the tie-break for the breakdown). */
export const errorTypes: Record<ErrorType, { label: string }> = {
  REQUIRED_MISSING: { label: "Required value missing" },
  INVALID_EMAIL: { label: "Invalid email" },
  INVALID_NUMBER: { label: "Invalid number" },
  INVALID_DATE: { label: "Invalid date" },
  INVALID_BOOLEAN: { label: "Invalid true/false value" },
  TYPE_MISMATCH: { label: "Wrong type" },
  DUPLICATE_IN_FILE: { label: "Duplicate in file" },
  UNIQUE_VIOLATION: { label: "Already exists in dataset" },
  MALFORMED_ROW: { label: "Malformed row" },
};
export const errorTypeOrder = Object.keys(errorTypes) as ErrorType[];

/** `RowError` from the API (pipeline/types.ts): `message` is the reason only. */
export type RowError = { rowNumber: number; sourceColumn: string | null; fieldKey: string | null; errorType: ErrorType; message: string };
