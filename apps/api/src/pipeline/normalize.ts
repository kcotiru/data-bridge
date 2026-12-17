import { createHash } from "node:crypto";
import type { FieldType, Value } from "./types";

const MAX = 512;
const PREFIX = "sha256:";

/**
 * Text form used for uniqueness (RecordUniqueValue.value). Null or "" never takes part.
 * Text over 512 characters is hashed to keep the primary key bounded; text that already
 * starts with the hash prefix is hashed too, so a short value can never equal a hash.
 */
export function normalizeUnique(type: FieldType, v: Value): string | null {
  if (v === null || v === "") return null;
  const s = type === "EMAIL" ? String(v).toLowerCase() : type === "NUMBER" ? String(Number(v)) : String(v);
  return s.length > MAX || s.startsWith(PREFIX) ? PREFIX + createHash("sha256").update(s).digest("hex") : s;
}
