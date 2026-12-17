import type { DateFormat, Transform } from "@/components/imports/use-import";
import type { FieldType } from "@/lib/field-types";

export type TransformType = Transform["type"];

/** Brief section 0: label and one-line help per transform. Key order is the Add transform menu's order. */
export const transforms: Record<TransformType, { label: string; help: string }> = {
  TRIM: { label: "Trim spaces", help: "Removes spaces at the start and end." },
  LOWERCASE: { label: "Lowercase", help: "Changes letters to lowercase." },
  UPPERCASE: { label: "Uppercase", help: "Changes letters to uppercase." },
  STRING_TO_NUMBER: { label: "To number", help: "Reads 1,234.5 as a number. Commas are thousands separators." },
  STRING_TO_BOOLEAN: { label: "To true/false", help: "Reads true/false, yes/no, y/n, 1/0 and t/f, in any case." },
  PARSE_DATE: { label: "Parse date", help: "Reads dates in the format you pick and stores them as YYYY-MM-DD." },
};
export const transformTypes = Object.keys(transforms) as TransformType[];

/** In API order, label = format plus an example. */
export const dateFormatItems: { value: DateFormat; label: string }[] = [
  { value: "YYYY-MM-DD", label: "YYYY-MM-DD (2024-01-31)" },
  { value: "MM/DD/YYYY", label: "MM/DD/YYYY (01/31/2024)" },
  { value: "DD/MM/YYYY", label: "DD/MM/YYYY (31/01/2024)" },
  { value: "DD-MM-YYYY", label: "DD-MM-YYYY (31-01-2024)" },
  { value: "YYYY/MM/DD", label: "YYYY/MM/DD (2024/01/31)" },
];

export const MAX_TRANSFORMS = 10;

export const transformLabel = (t: Transform) => (t.type === "PARSE_DATE" ? `${transforms.PARSE_DATE.label} (${t.format})` : transforms[t.type].label);

/** "Trim spaces, Parse date (DD/MM/YYYY)"; "No transforms" for an empty chain. */
export const chainSummary = (chain: Transform[]) => (chain.length === 0 ? "No transforms" : chain.map(transformLabel).join(", "));

/** Mirrors apps/api/src/pipeline/transforms.ts defaultTransforms, for a field with no saved or suggested mapping. */
export function defaultChain(type: FieldType): Transform[] {
  if (type === "NUMBER") return [{ type: "TRIM" }, { type: "STRING_TO_NUMBER" }];
  if (type === "BOOLEAN") return [{ type: "TRIM" }, { type: "STRING_TO_BOOLEAN" }];
  if (type === "DATE") return [{ type: "TRIM" }, { type: "PARSE_DATE", format: "YYYY-MM-DD" }];
  return [{ type: "TRIM" }];
}

/** The hint under the chain when it lacks the type's converter, else null. */
export function typeHint(type: FieldType, chain: Transform[]): string | null {
  const has = (t: TransformType) => chain.some((c) => c.type === t);
  if (type === "NUMBER" && !has("STRING_TO_NUMBER")) return "Without To number, values must already be plain numbers like -12.5, with no thousands separators.";
  if (type === "BOOLEAN" && !has("STRING_TO_BOOLEAN")) return "Without To true/false, values must be exactly true or false.";
  if (type === "DATE" && !has("PARSE_DATE")) return "Without Parse date, values must already look like 2024-01-31.";
  return null;
}
