"use client";

import { ChartColumn, CircleCheck, CircleX, FileUp, LoaderCircle, Rows3, TriangleAlert } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useId } from "react";
import { EmptyState } from "@/components/datasets/empty-state";
import { ImportStatusBadge } from "@/components/imports/import-status-badge";
import { formatDateTime, TableFrame } from "@/components/members/parts";
import { textLink } from "@/components/public-column";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatCount } from "@/lib/field-types";
import { cn } from "@/lib/utils";
import { type Dashboard, type Day, activitySummary, dailyRows, formatDay, formatStat, series, seriesKeys } from "./logic";

const plotHeight = "h-64 md:h-72";
// Recharts is loaded only once the data is here, behind a skeleton of the plot's exact height.
const ActivityPlot = dynamic(() => import("./activity-plot"), { ssr: false, loading: () => <Skeleton className={plotHeight} /> });

const tiles = [
  { key: "total", label: "Total imports", icon: FileUp, tone: "text-muted-foreground" },
  { key: "completed", label: "Completed", icon: CircleCheck, tone: "text-success" },
  { key: "completedWithErrors", label: "Completed with errors", icon: TriangleAlert, tone: "text-warning" },
  { key: "failed", label: "Failed", icon: CircleX, tone: "text-destructive" },
  // Not spinning: the dashboard is a snapshot.
  { key: "inProgress", label: "Queued or processing", icon: LoaderCircle, tone: "text-info" },
  { key: "recordsProcessed", label: "Records processed", icon: Rows3, tone: "text-muted-foreground" },
] as const;

function Stat({ n }: { n: number }) {
  const { text, full } = formatStat(n);
  if (!full) return text;
  return (
    <>
      <span aria-hidden="true" title={full}>
        {text}
      </span>
      <span className="sr-only">{full}</span>
    </>
  );
}

/** Brief section 4: six tiles; cancelled is the Total tile's footer. */
export function StatTiles({ totals }: { totals: Dashboard["totals"] | undefined }) {
  const id = useId();
  return (
    <section aria-label="Import totals" className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-6">
      {tiles.map(({ key, label, icon: Icon, tone }) => (
        <Card key={key} role="group" aria-labelledby={`${id}-${key}`} aria-busy={!totals || undefined}>
          <CardHeader>
            {/* Two lines tall, so figures line up when a label wraps ("Completed with errors"). */}
            <CardDescription id={`${id}-${key}`} className="flex min-h-10 items-start gap-2">
              <Icon aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", tone)} />
              {label}
            </CardDescription>
            <CardTitle className="text-3xl font-semibold tabular-nums">{totals ? <Stat n={totals[key]} /> : <Skeleton className="h-9 w-20" />}</CardTitle>
            {/* The footer's line is always there, so the tile doesn't grow when the data lands. */}
            {key === "total" &&
              (totals ? (
                <p className="min-h-4 text-xs text-muted-foreground tabular-nums">
                  {totals.cancelled > 0 && `Including ${formatCount(totals.cancelled)} cancelled`}
                </p>
              ) : (
                <Skeleton className="h-4 w-28" />
              ))}
          </CardHeader>
        </Card>
      ))}
    </section>
  );
}

const heading = { role: "heading", "aria-level": 2 } as const;

function DailyTable({ days }: { days: Day[] }) {
  const num = "text-right tabular-nums";
  return (
    <details>
      <summary className="w-fit cursor-pointer py-3 md:py-0 rounded-sm text-sm underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
        Show daily numbers
      </summary>
      <div className="mt-3">
        <TableFrame busy={false} scrollLabel="Daily import numbers">
          <Table>
            <caption className="sr-only">Imports per day, last 30 days</caption>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                {seriesKeys.map((k) => (
                  <TableHead key={k} className="text-right">
                    {series[k].label}
                  </TableHead>
                ))}
                <TableHead className="text-right">Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {dailyRows(days).map((d) => (
                <TableRow key={d.date}>
                  <TableCell className="whitespace-nowrap tabular-nums">{formatDay(d.date)}</TableCell>
                  {seriesKeys.map((k) => (
                    <TableCell key={k} className={num}>
                      {formatCount(d[k])}
                    </TableCell>
                  ))}
                  <TableCell className={num}>{formatCount(d.total)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableFrame>
      </div>
    </details>
  );
}

/** Brief section 4: stacked bars per day in the browser's time zone (shadcn chart, lazy), legend, summary and daily table. */
export function ActivityChart({ activity, newHref }: { activity: Day[] | undefined; newHref: string }) {
  const titleId = useId();
  const empty = activity?.every((d) => seriesKeys.every((k) => d[k] === 0));
  return (
    <Card aria-busy={!activity || undefined}>
      <CardHeader>
        <CardTitle id={titleId} {...heading}>
          Imports per day
        </CardTitle>
        <CardDescription>Last 30 days</CardDescription>
      </CardHeader>
      <CardContent>
        {empty ? (
          <EmptyState icon={<ChartColumn aria-hidden="true" />} title="No imports in the last 30 days" description="Imports you start will show up here by day.">
            <Link href={newHref} className={cn(buttonVariants({ variant: "outline" }), "h-11 md:h-8")}>
              New import
            </Link>
          </EmptyState>
        ) : (
          // While loading, the legend renders and the plot and summary row keep their heights: nothing shifts.
          <figure aria-labelledby={titleId} className="flex flex-col gap-4">
            {activity ? (
              <div role="img" aria-label={activitySummary(activity)} className={plotHeight}>
                <ActivityPlot activity={activity} />
              </div>
            ) : (
              <Skeleton className={plotHeight} />
            )}
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {seriesKeys.map((k) => (
                <li key={k} className="flex items-center gap-2">
                  <span aria-hidden="true" className="size-2.5 rounded-sm" style={{ backgroundColor: series[k].color }} />
                  {series[k].label}
                </li>
              ))}
            </ul>
            {activity ? <DailyTable days={activity} /> : <Skeleton className="my-3 h-5 w-36 md:my-0" />}
          </figure>
        )}
      </CardContent>
    </Card>
  );
}

/** Brief section 4: the five latest imports as a list. */
export function RecentImports({ orgId, recent }: { orgId: string; recent: Dashboard["recent"] | undefined }) {
  return (
    <Card aria-busy={!recent || undefined}>
      <CardHeader>
        <CardTitle {...heading}>Recent imports</CardTitle>
        <CardAction>
          <Link href={`/orgs/${orgId}/imports`} aria-label="View all imports" className={cn(textLink, "inline-flex min-h-11 items-center text-sm md:min-h-0")}>
            View all
          </Link>
        </CardAction>
      </CardHeader>
      <CardContent>
        {recent?.length === 0 ? (
          <EmptyState icon={<FileUp aria-hidden="true" />} title="No imports yet" description="Your five latest imports will be listed here." />
        ) : (
          <ul className="divide-y">
            {!recent
              ? Array.from({ length: 5 }, (_, i) => (
                  // Two 20 px lines, like a loaded row.
                  <li key={i} className="flex flex-col gap-1 py-3">
                    <Skeleton className="my-0.5 h-4 w-48 max-w-full" />
                    <Skeleton className="my-0.5 h-4 w-32" />
                  </li>
                ))
              : recent.map((i) => (
                  <li key={i.id} className="flex flex-col gap-1 py-3">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <Link
                        href={`/orgs/${orgId}/imports/${i.id}`}
                        title={i.fileName}
                        className="max-w-full min-w-0 truncate rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        {i.fileName}
                      </Link>
                      <ImportStatusBadge status={i.status} />
                    </div>
                    <p className="flex min-w-0 text-sm text-muted-foreground tabular-nums">
                      <span className="truncate" title={i.datasetName}>
                        {i.datasetName}
                      </span>
                      <span className="shrink-0 whitespace-pre">, {formatDateTime(i.createdAt)}</span>
                    </p>
                  </li>
                ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
