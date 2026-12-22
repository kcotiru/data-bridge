"use client";

import Link from "next/link";
import { notFound, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { useDataset } from "@/components/datasets/use-dataset";
import { ErrorsSection } from "@/components/imports/errors-section";
import { ImportActions } from "@/components/imports/import-actions";
import { ImportProgress } from "@/components/imports/import-progress";
import { durationLabel } from "@/components/imports/logic";
import { type Import, POLLED, useImport } from "@/components/imports/use-import";
import { formatDateTime, LoadError } from "@/components/members/parts";
import { pageTitle, textLink } from "@/components/public-column";
import { useAnnouncer } from "@/components/use-announcer";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { isApiError } from "@/lib/api";
import { useOrg } from "@/lib/auth";
import { useBrowserFormat } from "@/lib/intl";
import { countOf, formatBytes } from "@/lib/field-types";

// Skeleton text bars sit in a 20 px line box, the height of the text-sm line they stand in for (no layout shift).
const line = "my-0.5 h-4";
const DRAFT_STAGE = new Set<Import["status"]>(["DRAFT", "VALIDATING", "VALIDATED"]);

const errorsDescription = (s: Import["status"]) =>
  POLLED.has(s)
    ? "Rows that failed validation, plus any that fail while importing. Updated when the import finishes."
    : s === "FAILED" || s === "CANCELLED"
      ? "Every row with an error, including rows the import didn't reach."
      : "Every row that wasn't imported, and why.";

/** Brief section 3 timings; no live-ticking duration. */
function timings(imp: Import): [string, string][] {
  const at = (iso: string | null, missing: string) => (iso ? formatDateTime(iso) : missing);
  return [
    ["Created", formatDateTime(imp.createdAt)],
    ["Validated", at(imp.validatedAt, "Not yet")],
    ["Queued", at(imp.queuedAt, "Not yet")],
    ["Started", at(imp.startedAt, imp.status === "CANCELLED" ? "Didn't start" : "Not yet")],
    ["Finished", at(imp.finishedAt, "Not yet")],
    ["Duration", durationLabel(imp)],
  ];
}

function ImportsBreadcrumb({ orgId, fileName }: { orgId: string; fileName: string | undefined }) {
  return (
    <Breadcrumb>
      <BreadcrumbList>
        <BreadcrumbItem>
          <BreadcrumbLink render={<Link href={`/orgs/${orgId}/imports`} />} className="rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            Imports
          </BreadcrumbLink>
        </BreadcrumbItem>
        <BreadcrumbSeparator />
        <BreadcrumbItem className="min-w-0">
          {fileName === undefined ? (
            <Skeleton className="h-4 w-32" />
          ) : (
            <BreadcrumbPage className="truncate" title={fileName}>
              {fileName}
            </BreadcrumbPage>
          )}
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );
}

/** `/orgs/[orgId]/imports/[importId]` (brief section 3). Polls every 2 s while queued or processing. */
export function ImportView({ orgId, importId }: { orgId: string; importId: string }) {
  // Server data paints in en-US and UTC, then this re-render switches to the browser's formats.
  useBrowserFormat();
  const router = useRouter();
  const org = useOrg(orgId, { refetchOnMount: false });
  const query = useImport(orgId, importId);
  const { announce, region } = useAnnouncer();
  const badgeRef = useRef<HTMLDivElement>(null);
  const loaded = query.data;
  const draft = !!loaded && DRAFT_STAGE.has(loaded.status);
  const imp = draft ? undefined : loaded;
  // Field labels for the errors table; without them it shows the key.
  const dataset = useDataset(orgId, imp?.datasetId ?? null);

  useEffect(() => {
    if (draft) router.replace(`/orgs/${orgId}/imports/new?importId=${encodeURIComponent(importId)}`);
  }, [draft, router, orgId, importId]);

  // Deleted with its dataset, or another org's id: the stock not-found page.
  if (isApiError(query.error, 404)) notFound();

  if (query.isError && !loaded) {
    return (
      <div className="mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-6">
        <div className="flex flex-col gap-2">
          <ImportsBreadcrumb orgId={orgId} fileName="Import" />
          <h1 className={pageTitle}>Import</h1>
        </div>
        <LoadError title="Couldn't load this import" retrying={query.isFetching} onRetry={() => void query.refetch()} />
      </div>
    );
  }

  if (!imp) return <ImportSkeleton orgId={orgId} />;

  return (
    <div className="mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-6">
      {org.data && <title>{`${imp.fileName} - ${org.data.name} - DataBridge`}</title>}
      {region}
      <div className="flex min-w-0 flex-col gap-2">
        <ImportsBreadcrumb orgId={orgId} fileName={imp.fileName} />
        <h1 className={`${pageTitle} wrap-anywhere`}>{imp.fileName}</h1>
        <p className="text-sm text-muted-foreground tabular-nums wrap-anywhere">
          Into{" "}
          <Link href={`/orgs/${orgId}/datasets/${imp.datasetId}`} className={textLink}>
            {imp.datasetName}
          </Link>
          . {countOf(imp.rowCount, "row")}, {formatBytes(imp.fileSize)}. Started by {imp.createdBy.name}.
        </p>
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <ImportProgress
          imp={imp}
          mode="import"
          announce={announce}
          staleSince={query.isError ? query.dataUpdatedAt : null}
          badgeRef={badgeRef}
          actions={<ImportActions orgId={orgId} imp={imp} badgeRef={badgeRef} />}
        />
        <TimingsCard>
          {timings(imp).map(([label, value]) => (
            <div key={label}>
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="text-sm tabular-nums">{value}</dd>
            </div>
          ))}
        </TimingsCard>
      </div>
      <section aria-labelledby="row-errors" className="flex min-w-0 flex-col gap-4">
        <div>
          <ErrorsHeading />
          <p className="text-sm text-muted-foreground">{errorsDescription(imp.status)}</p>
        </div>
        <ErrorsSection orgId={orgId} importId={imp.id} fields={dataset.data?.fields} showStage running={POLLED.has(imp.status)} />
      </section>
    </div>
  );
}

function TimingsCard({ children }: { children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          Timings
        </CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="flex flex-col gap-3">{children}</dl>
      </CardContent>
    </Card>
  );
}

const ErrorsHeading = () => (
  <h2 id="row-errors" className="text-lg font-semibold">
    Row errors
  </h2>
);

/** The page while the import loads: also the route's loading.tsx, shown at once on client navigation. */
export function ImportSkeleton({ orgId }: { orgId: string }) {
  return (
    <div className="mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-6" aria-busy="true">
      <div className="flex min-w-0 flex-col gap-2">
        <ImportsBreadcrumb orgId={orgId} fileName={undefined} />
        <h1 className="sr-only">Import</h1>
        <Skeleton className="h-8 w-64 max-w-full" />
        <Skeleton className={`${line} w-80 max-w-full`} />
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        {/* Mirrors ImportProgress row for row: badge and one action (full width at 390), bar and its line,
            the three counts, and the status line (two lines at 390). */}
        <Card>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-11 w-full sm:w-32 md:h-8" />
            </div>
            <div className="flex flex-col gap-2">
              <Skeleton className="h-2 w-full" />
              <Skeleton className={`${line} w-56 max-w-full`} />
            </div>
            <div className="grid grid-cols-3 gap-4">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex flex-col gap-1">
                  <Skeleton className={`${line} w-16`} />
                  <Skeleton className="h-8 w-20" />
                </div>
              ))}
            </div>
            <Skeleton className="my-0.5 h-9 w-full sm:h-4" />
          </CardContent>
        </Card>
        <TimingsCard>
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i}>
              <Skeleton className={`${line} w-16`} />
              <Skeleton className={`${line} w-32`} />
            </div>
          ))}
        </TimingsCard>
      </div>
      <section aria-labelledby="row-errors" className="flex min-w-0 flex-col gap-4">
        <div>
          <ErrorsHeading />
          <Skeleton className={`${line} w-72 max-w-full`} />
        </div>
        <Skeleton className="h-40 w-full" />
      </section>
    </div>
  );
}
