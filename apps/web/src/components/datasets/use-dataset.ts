import { useQuery } from "@tanstack/react-query";
import { api, apiPath } from "@/lib/api";
import type { Dataset } from "./schema";

export const datasetKey = (orgId: string, datasetId: string) => ["dataset", orgId, datasetId];

/** `["dataset", orgId, id]`. A null id (the import wizard before a dataset is chosen) fetches nothing. */
export function useDataset(orgId: string, datasetId: string | null) {
  return useQuery({
    queryKey: datasetKey(orgId, datasetId ?? ""),
    queryFn: () => api<Dataset>(apiPath`/orgs/${orgId}/datasets/${datasetId!}`),
    enabled: datasetId !== null,
  });
}
