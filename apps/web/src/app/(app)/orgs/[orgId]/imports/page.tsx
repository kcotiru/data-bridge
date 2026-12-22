"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { FileUp, SearchX } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { use, useEffect, useRef } from "react";
import { EmptyState } from "@/components/datasets/empty-state";
import { type ImportListItem, ImportFilters, ImportsTable } from "@/components/imports/history";
import { type HistoryFilters, MAX_PAGES, hasFilters, historyApiSearch, historySearch, parseHistoryFilters } from "@/components/imports/logic";
import { LoadError } from "@/components/members/parts";
import { pageTitle } from "@/components/public-column";
import { TablePagination } from "@/components/table-pagination";
import { Button, buttonVariants } from "@/components/ui/button";
import { api, apiPath } from "@/lib/api";
import { useOrg } from "@/lib/auth";
import { formatCount } from "@/lib/field-types";
import { clampPage, pageCount } from "@/lib/pagination";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 20;
type HistoryPage = { items: ImportListItem[]; total: number; page: number; pageSize: number };
const ACTIVE = new Set(["PENDING", "PROCESSING"]);

// Native replaceState updates useSearchParams without a server round trip (the dataset page precedent).
const writeUrl = (qs: string) => window.history.replaceState(null, "", qs ? `?${qs}` : window.location.pathname);
const writeFilters = (f: HistoryFilters) => writeUrl(historySearch(f).toString());

/** `/orgs/[orgId]/imports` (brief section 2). Filters and page live in the URL, cleaned before any request. */
export default function ImportsPage({ params }: PageProps<"/orgs/[orgId]/imports">) {
  const { orgId } = use(params);
  const org = useOrg(orgId, { refetchOnMount: false });
  const search = useSearchParams();
  const statusRef = useRef<HTMLButtonElement>(null);
  const filters = parseHistoryFilters(search);
  const filtered = hasFilters(filters);

  const imports = useQuery({
    queryKey: ["imports", orgId, filters],
    queryFn: () => api<HistoryPage>(`${apiPath`/orgs/${orgId}/imports`}?${historyApiSearch(filters)}`),
    placeholderData: keepPreviousData,
    // Every 10 s only while a row on screen is still running; never after an error.
    refetchInterval: (q) => (!q.state.error && q.state.data?.items.some((i) => ACTIVE.has(i.status)) ? 10_000 : false),
  });
  const data = imports.isPlaceholderData ? undefined : imports.data;
  const shown = imports.data;
  const pages = pageCount(shown?.total ?? 0, PAGE_SIZE, MAX_PAGES);

  // A hand-edited or stale URL is written back cleaned; a page past the end, once the total is known.
  const page = data ? clampPage(String(filters.page), pages) : filters.page;
  const cleaned = historySearch({ ...filters, page }).toString();
  useEffect(() => {
    if (cleaned !== search.toString()) writeUrl(cleaned);
  }, [cleaned, search]);

  const change = (next: Partial<HistoryFilters>) => writeFilters({ ...filters, ...next, page: 1 });
  const newHref = `/orgs/${orgId}/imports/new`;
  // Focus once the cleared result has rendered: before that the Status trigger is still disabled under My drafts,
  // and a result with no imports at all swaps the filters for the empty state (then its Show my drafts button).
  const focusStatus = useRef(false);
  const emptyActionRef = useRef<HTMLButtonElement>(null);
  const clear = () => {
    change({ status: [], mine: false, datasetId: null, from: null, to: null });
    focusStatus.current = true;
  };
  useEffect(() => {
    if (filtered || !data || !focusStatus.current) return;
    focusStatus.current = false;
    (statusRef.current ?? emptyActionRef.current)?.focus();
  }, [filtered, data]);

  let content: React.ReactNode;
  if (imports.isError && !shown) {
    content = <LoadError title="Couldn't load imports" retrying={imports.isFetching} onRetry={() => void imports.refetch()} />;
  } else if (data?.total === 0 && !filtered) {
    content = (
      <EmptyState icon={<FileUp aria-hidden="true" />} title="No imports yet" description="Upload a CSV to bring rows into a dataset.">
        <Link href={newHref} className={cn(buttonVariants({ variant: "outline" }), "h-11 md:h-8")}>
          New import
        </Link>
        {/* The filters are hidden here, and a draft never counts as an import: the way back to one. */}
        <Button ref={emptyActionRef} variant="ghost" className="h-11 md:h-8" onClick={() => change({ mine: true, status: [] })}>
          Show my drafts
        </Button>
      </EmptyState>
    );
  } else if (data?.total === 0) {
    content = (
      <EmptyState icon={<SearchX aria-hidden="true" />} title="No imports match these filters" description="Try a different status, dataset or date range.">
        <Button variant="outline" className="h-11 md:h-8" onClick={clear}>
          Clear filters
        </Button>
      </EmptyState>
    );
  } else {
    content = (
      <>
        <ImportsTable
          orgId={orgId}
          caption={`Imports in ${org.data?.name ?? "this organization"}, page ${formatCount(page)} of ${formatCount(pages)}`}
          items={shown?.items}
          busy={imports.isFetching}
          dim={imports.isPlaceholderData}
        />
        {shown && <TablePagination page={page} pages={pages} total={shown.total} noun="imports" onPage={(next) => writeFilters({ ...filters, page: next })} />}
      </>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-6">
      {org.data && <title>{`Imports - ${org.data.name} - DataBridge`}</title>}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className={pageTitle}>Imports</h1>
          <p className="text-sm text-muted-foreground">Every import started in this organization.</p>
        </div>
        <Link href={newHref} className={cn(buttonVariants(), "h-11 w-full md:h-8 md:w-auto")}>
          New import
        </Link>
      </div>
      {!(data?.total === 0 && !filtered) && <ImportFilters orgId={orgId} filters={filters} onChange={change} onClear={clear} statusRef={statusRef} />}
      {content}
    </div>
  );
}
