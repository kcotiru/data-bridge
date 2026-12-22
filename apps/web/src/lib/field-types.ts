import { formatter } from "./intl";

export type FieldType = "STRING" | "NUMBER" | "EMAIL" | "DATE" | "BOOLEAN";

/** Design-system section 6: the single source for field type labels. Key order is the select's option order. */
export const fieldTypes: Record<FieldType, { label: string }> = {
  STRING: { label: "Text" },
  NUMBER: { label: "Number" },
  EMAIL: { label: "Email" },
  DATE: { label: "Date" },
  BOOLEAN: { label: "True/false" },
};
export const fieldTypeItems = (Object.keys(fieldTypes) as FieldType[]).map((value) => ({ value, label: fieldTypes[value].label }));

// The default 3 fraction digits would round stored values ("1,234.5679").
const numberFormat = formatter((locale) => new Intl.NumberFormat(locale, { maximumFractionDigits: 20 }));
// Dates are stored as YYYY-MM-DD, which parses as UTC midnight: without timeZone the day shifts west of UTC.
const dateFormat = formatter((locale) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }));

export const formatCount = (n: number) => numberFormat().format(n);
/** "1 field", "40,000 records". */
export const countOf = (n: number, noun: string) => `${formatCount(n)} ${noun}${n === 1 ? "" : "s"}`;

/** A record value as cell text (brief section 0). Null for an empty cell: null, or a key the record doesn't have. */
export function cellText(type: FieldType, value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (type === "NUMBER" && typeof value === "number") return numberFormat().format(value);
  if (type === "BOOLEAN" && typeof value === "boolean") return value ? "True" : "False";
  if (type === "DATE" && typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return dateFormat().format(new Date(value));
  return String(value);
}

/** A field key from its label: "Email address" gives email_address, "2024 revenue (€)" gives f_2024_revenue. */
export function deriveKey(label: string): string {
  const key = label
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return (/^[0-9]/.test(key) ? `f_${key}` : key).slice(0, 63).replace(/_+$/, "");
}

/**
 * The key a row should get when its label changes, or null to leave the key alone. Only new rows
 * follow their label, and only until the user types a key of their own (emptying it hands it back).
 * A saved field's key is its permanent name in stored records, so relabelling never renames it.
 */
export function followKey(row: { fieldId: string | null; manual: boolean }, label: string): string | null {
  return row.fieldId || row.manual ? null : deriveKey(label);
}

const byteFormat = (unit: string) => formatter((locale) => new Intl.NumberFormat(locale, { style: "unit", unit, maximumFractionDigits: 1 }));
const byteFormats = { kilobyte: byteFormat("kilobyte"), megabyte: byteFormat("megabyte") };
/** Base 1024: "850 kB" below 1 MB, else "2.1 MB". The 20 MB upload limit (20,971,520 bytes) shows as "20 MB". */
export const formatBytes = (n: number) =>
  n < 1024 * 1024 ? byteFormats.kilobyte().format(n / 1024) : byteFormats.megabyte().format(n / 1024 / 1024);

/** The largest two non-zero units: "1 h 5 min", "2 min 14 s", "8 s"; "Under a second" below 1 s. */
export function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 1) return "Under a second";
  const parts = [
    [Math.floor(s / 3600), "h"],
    [Math.floor(s / 60) % 60, "min"],
    [s % 60, "s"],
  ] as const;
  const first = parts.findIndex(([n]) => n > 0);
  return parts
    .slice(first, first + 2)
    .filter(([n]) => n > 0)
    .map(([n, u]) => `${n} ${u}`)
    .join(" ");
}
