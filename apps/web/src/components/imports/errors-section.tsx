"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CircleCheck, ListChecks } from "lucide-react";
import { useId, useRef, useState } from "react";
import { EmptyState } from "@/components/datasets/empty-state";
import { LoadError, SkeletonRows, TableFrame } from "@/components/members/parts";
import { TablePagination } from "@/components/table-pagination";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, apiPath } from "@/lib/api";
import { formatCount } from "@/lib/field-types";
import { pageCount } from "@/lib/pagination";
import { type ErrorType, errorTypeOrder, errorTypes, type RowError } from "./error-types";
import { withPageOneCounts } from "./logic";

const PAGE_SIZE = 50;
const MAX_PAGES = 10_000;
type ErrorsPage = {
  items: (RowError & { id: string; phase: "VALIDATION" | "IMPORT" })[];
  /** Page 1 only; null on later pages (withPageOneCounts). */
  total: number | null;
  breakdown: Partial<Record<ErrorType, number>> | null;
};

export function ErrorTypeBadge({ type }: { type: ErrorType }) {
  return <Badge variant="outline">{errorTypes[type].label}</Badge>;
}

const Empty = () => <span className="sr-only">Empty</span>;

/**
 * Brief section 1 step 6: the breakdown, the error-type filter, the errors table and its pagination (page and
 * filter are local state). Shared by the wizard's Review step and the detail page (`showStage`).
 * `fields` gives the Field column its labels; without them it shows the key. `running`: the import hasn't
 * finished, so an empty list is "so far" (detail page).
 */
export function ErrorsSection({ orgId, importId, fields, showStage, running }: {
  orgId: string;
  importId: string;
  fields?: { key: string; label: string }[];
  showStage?: boolean;
  running?: boolean;
}) {
  const id = useId();
  const frameRef = useRef<HTMLDivElement>(null);
  const [errorType, setErrorType] = useState<ErrorType | null>(null);
  const [page, setPage] = useState(1);
  const errorsPage = (n: number) => ({
    queryKey: ["import-errors", orgId, importId, errorType ?? "all", n],
    queryFn: () =>
      api<ErrorsPage>(
        `${apiPath`/orgs/${orgId}/imports/${importId}/errors`}?${new URLSearchParams({ page: String(n), pageSize: String(PAGE_SIZE), ...(errorType && { errorType }) })}`,
      ),
    placeholderData: keepPreviousData,
  });
  const errors = useQuery(errorsPage(page));
  // Later pages carry no total or breakdown: page 1 (the same query on page 1) supplies them.
  const pageOne = useQuery(errorsPage(1));
  const columns = showStage ? 6 : 5;

  const failed = [errors, pageOne].find((q) => q.isError && !q.data);
  if (failed) {
    return <LoadError title="Couldn't load the row errors" retrying={failed.isFetching} onRetry={() => void failed.refetch()} />;
  }
  const data = withPageOneCounts(errors.data, pageOne.data);
  const counts = data
    ? errorTypeOrder.filter((t) => data.breakdown[t]).sort((a, b) => data.breakdown[b]! - data.breakdown[a]!) // stable: ties keep section 7 order
    : [];
  if (data && counts.length === 0) {
    return running ? (
      <EmptyState icon={<ListChecks aria-hidden="true" />} title="No row errors so far" description="Rows that fail while importing will be listed here." />
    ) : (
      <EmptyState icon={<CircleCheck aria-hidden="true" />} title="No row errors" description="Every row passed validation." />
    );
  }
  const all = counts.reduce((n, t) => n + data!.breakdown[t]!, 0);
  const labelOf = new Map(fields?.map((f) => [f.key, f.label]));
  const pages = pageCount(data?.total ?? 0, PAGE_SIZE, MAX_PAGES);
  const filterItems = [
    { value: null, label: `All error types (${formatCount(all)})` },
    ...counts.map((t) => ({ value: t, label: `${errorTypes[t].label} (${formatCount(data!.breakdown[t]!)})` })),
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3">
        <div>
          <h3 className="text-base font-semibold">Errors by type</h3>
          <p className="text-sm text-muted-foreground">
            A row can have more than one error, so these can add up to more than the rows with errors.
          </p>
        </div>
        {!data ? (
          <div aria-busy="true" className="flex flex-col gap-2 sm:max-w-md">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-5 w-full" />
            ))}
          </div>
        ) : (
          <ul className="divide-y rounded-lg border sm:max-w-md">
            {counts.map((t) => (
              <li key={t} className="flex items-center justify-between gap-3 px-3 py-2">
                <ErrorTypeBadge type={t} />
                <span className="text-sm tabular-nums">{formatCount(data.breakdown[t]!)}</span>
              </li>
            ))}
          </ul>
        )}
        {/* ponytail: checks the page on screen only (the API has no per-phase count); add one to the breakdown if users miss it. */}
        {showStage && data?.items.some((e) => e.phase === "IMPORT") && (
          <p className="text-sm text-muted-foreground">Stage Import means the value was imported by someone else after this file was validated.</p>
        )}
      </div>
      {counts.length > 1 && (
        <div className="flex flex-col gap-2 sm:w-72">
          <Label htmlFor={`${id}-type`}>Error type</Label>
          <Select
            items={filterItems}
            value={errorType}
            onValueChange={(t) => {
              setErrorType(t);
              setPage(1);
            }}
          >
            <SelectTrigger id={`${id}-type`} className="w-full data-[size=default]:h-11 md:data-[size=default]:h-8">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {filterItems.map((item) => (
                <SelectItem key={item.value ?? "all"} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <TableFrame ref={frameRef} busy={errors.isFetching} dim={errors.isPlaceholderData} scrollLabel="Row errors table">
        <Table>
          <caption className="sr-only">
            Row errors, page {formatCount(page)} of {formatCount(pages)}
          </caption>
          <TableHeader>
            <TableRow>
              <TableHead className="text-right">Row</TableHead>
              <TableHead>Column</TableHead>
              <TableHead>Field</TableHead>
              <TableHead>Error</TableHead>
              <TableHead>Message</TableHead>
              {showStage && <TableHead>Stage</TableHead>}
            </TableRow>
          </TableHeader>
          {!data ? (
            <SkeletonRows rows={5} columns={columns} />
          ) : (
            <TableBody>
              {data.items.map((e) => (
                <TableRow key={e.id} className="*:py-3 md:*:py-2">
                  <TableCell className="text-right whitespace-nowrap tabular-nums">{formatCount(e.rowNumber)}</TableCell>
                  <TableCell className="min-w-32">
                    {e.sourceColumn !== null ? (
                      <div className="max-w-48 truncate font-mono text-sm" title={e.sourceColumn}>
                        {e.sourceColumn}
                      </div>
                    ) : (
                      <span className="text-muted-foreground">{e.fieldKey !== null ? "Not mapped" : "Whole row"}</span>
                    )}
                  </TableCell>
                  <TableCell className="min-w-32">
                    {e.fieldKey === null ? (
                      <Empty />
                    ) : (
                      <div className="max-w-48 truncate" title={labelOf.get(e.fieldKey) ?? e.fieldKey}>
                        {labelOf.get(e.fieldKey) ?? e.fieldKey}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <ErrorTypeBadge type={e.errorType} />
                  </TableCell>
                  <TableCell className="max-w-md min-w-64 whitespace-normal">{e.message}</TableCell>
                  {showStage && <TableCell className="whitespace-nowrap">{e.phase === "IMPORT" ? "Import" : "Validation"}</TableCell>}
                </TableRow>
              ))}
            </TableBody>
          )}
        </Table>
      </TableFrame>
      {errors.isError && <LoadError title="Couldn't load the row errors" retrying={errors.isFetching} onRetry={() => void errors.refetch()} />}
      {data && (
        <TablePagination
          page={page}
          pages={pages}
          total={data.total}
          noun="errors"
          onPage={(next) => {
            setPage(next);
            frameRef.current?.focus();
          }}
        />
      )}
      {showStage && data && data.total > PAGE_SIZE * MAX_PAGES && (
        <p className="text-sm text-muted-foreground">Showing the first 500,000 errors. Download the failed rows for the rest.</p>
      )}
    </div>
  );
}
