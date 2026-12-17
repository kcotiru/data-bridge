"use client";

import { notFound, useSearchParams } from "next/navigation";
import { use, useCallback, useRef } from "react";
import { DatasetsBreadcrumb } from "@/components/datasets/dataset-form";
import { SchemaTab } from "@/components/datasets/schema-tab";
import { RecordsTab, TemplatesTab } from "@/components/datasets/tables";
import { useDataset } from "@/components/datasets/use-dataset";
import { formatDate, LoadError } from "@/components/members/parts";
import { pageTitle } from "@/components/public-column";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { isApiError } from "@/lib/api";
import { useOrg } from "@/lib/auth";
import { countOf } from "@/lib/field-types";
import { canManageDatasets } from "@/lib/roles";

const TABS = ["schema", "records", "templates"] as const;
type Tab = (typeof TABS)[number];
// 44 px tall below md (brief section 4); the installed size above.
const trigger = "h-11 md:h-[calc(100%-1px)]";

export default function DatasetPage({ params }: PageProps<"/orgs/[orgId]/datasets/[datasetId]">) {
  const { orgId, datasetId } = use(params);
  const org = useOrg(orgId, { refetchOnMount: false });
  const dataset = useDataset(orgId, datasetId);
  const search = useSearchParams();
  const templatesPanel = useRef<HTMLDivElement>(null);
  const raw = search.get("tab");
  const tab: Tab = TABS.includes(raw as Tab) ? (raw as Tab) : "schema";

  // The tab and page live in the URL. Native replaceState updates useSearchParams without a server round trip.
  const setParams = useCallback((next: Record<string, string | null>) => {
    const p = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(next)) {
      if (v === null) p.delete(k);
      else p.set(k, v);
    }
    window.history.replaceState(null, "", `?${p}`);
  }, []);
  const setPage = useCallback((page: number) => setParams({ page: String(page) }), [setParams]);

  // Deleted, or another org's id: the stock not-found page (the org shell does the same for a foreign org).
  if (isApiError(dataset.error, 404)) notFound();

  const ds = dataset.data;
  if (dataset.isError && !ds) {
    return (
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
        <h1 className={pageTitle}>Dataset</h1>
        <LoadError title="Couldn't load this dataset" retrying={dataset.isFetching} onRetry={() => void dataset.refetch()} />
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-6">
      {ds && org.data && <title>{`${ds.name} - ${org.data.name} - DataBridge`}</title>}
      <div className="flex min-w-0 flex-col gap-2" aria-busy={!ds || undefined}>
        <DatasetsBreadcrumb orgId={orgId}>{ds?.name}</DatasetsBreadcrumb>
        {ds ? (
          <>
            <h1 className={`${pageTitle} wrap-anywhere`}>{ds.name}</h1>
            {ds.description && <p className="text-sm text-muted-foreground wrap-anywhere">{ds.description}</p>}
            <p className="text-sm text-muted-foreground tabular-nums">
              {countOf(ds.fields.length, "field")}, {countOf(ds.recordCount, "record")}. Updated {formatDate(ds.updatedAt)}.
            </p>
          </>
        ) : (
          <>
            <h1 className="sr-only">Dataset</h1>
            <Skeleton className="h-8 w-64 max-w-full" />
            <Skeleton className="h-4 w-80 max-w-full" />
          </>
        )}
      </div>
      <Tabs
        value={tab}
        onValueChange={(value) => setParams({ tab: value as Tab, page: null })}
        className="min-w-0 gap-6"
      >
        <TabsList className="w-full group-data-horizontal/tabs:h-auto md:w-fit md:group-data-horizontal/tabs:h-8">
          <TabsTrigger value="schema" className={trigger}>
            Schema
          </TabsTrigger>
          <TabsTrigger value="records" className={trigger}>
            Records
          </TabsTrigger>
          <TabsTrigger value="templates" className={trigger}>
            Templates
          </TabsTrigger>
        </TabsList>
        {/* keepMounted: the Schema draft survives a visit to Records or Templates without a prompt. */}
        <TabsContent value="schema" keepMounted className="min-w-0">
          {org.data ? (
            <SchemaTab orgId={orgId} orgName={org.data.name} manager={canManageDatasets(org.data.role)} dataset={ds} />
          ) : (
            <Skeleton className="h-64 w-full" />
          )}
        </TabsContent>
        <TabsContent value="records" className="min-w-0">
          {ds && <RecordsTab orgId={orgId} dataset={ds} rawPage={search.get("page")} onPage={setPage} />}
        </TabsContent>
        <TabsContent value="templates" ref={templatesPanel} className="min-w-0">
          {ds && <TemplatesTab orgId={orgId} dataset={ds} panelRef={templatesPanel} />}
        </TabsContent>
      </Tabs>
    </div>
  );
}
