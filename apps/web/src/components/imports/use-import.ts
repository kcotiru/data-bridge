import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { api, ApiError, apiPath } from "@/lib/api";
import type { ImportStatus } from "./import-status-badge";

// Mirrors apps/api/src/pipeline/types.ts and imports/config.schema.ts.
export type DateFormat = "YYYY-MM-DD" | "MM/DD/YYYY" | "DD/MM/YYYY" | "DD-MM-YYYY" | "YYYY/MM/DD";
export type Transform =
  | { type: "TRIM" | "LOWERCASE" | "UPPERCASE" | "STRING_TO_NUMBER" | "STRING_TO_BOOLEAN" }
  | { type: "PARSE_DATE"; format: DateFormat };
export type FieldMapping = { fieldKey: string; sourceColumn: string | null; transforms: Transform[] };
export type ImportConfig = { mappings: FieldMapping[] };

/** `GET /imports/:id` (brief section 0). `suggestedConfig` only while `config` is null. */
export type Import = {
  id: string;
  datasetId: string;
  datasetName: string;
  createdBy: { name: string };
  fileName: string;
  fileSize: number;
  headers: string[];
  rowCount: number;
  config: ImportConfig | null;
  suggestedConfig?: ImportConfig;
  status: ImportStatus;
  validRows: number;
  invalidRows: number;
  processedRows: number;
  successCount: number;
  failedCount: number;
  checkpointRow: number;
  cancelRequestedAt: string | null;
  lastError: string | null;
  createdAt: string;
  validatedAt: string | null;
  queuedAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
};

export const POLLED = new Set<ImportStatus>(["VALIDATING", "PENDING", "PROCESSING"]);
const FINISHED = new Set<ImportStatus>(["COMPLETED", "COMPLETED_WITH_ERRORS", "FAILED", "CANCELLED"]);
export const importKey = (orgId: string, id: string) => ["import", orgId, id];
/** A 4xx (404 included) is final: polling stops. A network error or 5xx keeps polling, so "Retrying." stays true. */
const finalError = (err: unknown) => err instanceof ApiError && err.status >= 400 && err.status < 500;

/**
 * `["import", orgId, id]`, polled every 2 s while VALIDATING, PENDING or PROCESSING. TanStack Query pauses
 * the interval in a hidden tab and stops it on unmount. When a polled status comes to rest, the queries it
 * changed are invalidated once. Call it once per page and pass the data down.
 */
export function useImport(orgId: string, importId: string | null) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: importKey(orgId, importId ?? ""),
    queryFn: () => api<Import>(apiPath`/orgs/${orgId}/imports/${importId!}`),
    enabled: importId !== null,
    refetchInterval: (q) => (!finalError(q.state.error) && q.state.data && POLLED.has(q.state.data.status) ? 2000 : false),
  });

  const imp = query.data;
  const seen = useRef<{ id: string; status: ImportStatus } | null>(null);
  useEffect(() => {
    if (!imp) return;
    const was = seen.current?.id === imp.id ? seen.current.status : null;
    seen.current = { id: imp.id, status: imp.status };
    if (!was || !POLLED.has(was) || POLLED.has(imp.status)) return;
    const keys = [["import-errors", orgId, imp.id], ["imports", orgId], ["dashboard", orgId], ["dataset", orgId, imp.datasetId]];
    if (FINISHED.has(imp.status)) keys.push(["records", orgId, imp.datasetId], ["datasets", orgId]);
    for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey });
  }, [imp, orgId, queryClient]);

  return query;
}
