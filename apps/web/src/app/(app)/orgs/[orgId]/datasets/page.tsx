"use client";

import { useQuery } from "@tanstack/react-query";
import { Database } from "lucide-react";
import Link from "next/link";
import { use } from "react";
import type { DatasetSummary } from "@/components/datasets/schema";
import { EmptyState } from "@/components/datasets/empty-state";
import { formatDate, LoadError, SkeletonRows, TableFrame } from "@/components/members/parts";
import { pageTitle } from "@/components/public-column";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, apiPath } from "@/lib/api";
import { useOrg } from "@/lib/auth";
import { formatCount } from "@/lib/field-types";
import { canManageDatasets } from "@/lib/roles";
import { cn } from "@/lib/utils";

export default function DatasetsPage({ params }: PageProps<"/orgs/[orgId]/datasets">) {
  const { orgId } = use(params);
  const org = useOrg(orgId, { refetchOnMount: false });
  const datasets = useQuery({
    queryKey: ["datasets", orgId],
    queryFn: () => api<DatasetSummary[]>(apiPath`/orgs/${orgId}/datasets`),
  });
  const manager = !!org.data && canManageDatasets(org.data.role);
  const newHref = `/orgs/${orgId}/datasets/new`;
  const list = datasets.data;

  let content: React.ReactNode;
  if (datasets.isError && !list) {
    content = <LoadError title="Couldn't load datasets" retrying={datasets.isFetching} onRetry={() => void datasets.refetch()} />;
  } else if (list?.length === 0) {
    content = (
      <EmptyState
        icon={<Database aria-hidden="true" />}
        title="No datasets yet"
        description={manager ? "A dataset defines the fields every imported row must match." : "Ask an owner or admin to create one."}
      >
        {manager && (
          <Link href={newHref} className={cn(buttonVariants({ variant: "outline" }), "h-11 md:h-8")}>
            Create dataset
          </Link>
        )}
      </EmptyState>
    );
  } else {
    content = (
      <>
        <TableFrame busy={datasets.isFetching} dim={datasets.isFetching && !datasets.isPending}>
          <Table>
            <caption className="sr-only">Datasets in {org.data?.name}</caption>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Description</TableHead>
                <TableHead className="text-right">Fields</TableHead>
                <TableHead className="text-right">Records</TableHead>
                <TableHead>Updated</TableHead>
              </TableRow>
            </TableHeader>
            {!list ? (
              <SkeletonRows rows={5} columns={5} />
            ) : (
              <TableBody>
                {list.map((d) => (
                  <TableRow key={d.id} className="*:py-3 md:*:py-2">
                    <TableCell>
                      <Link
                        href={`/orgs/${orgId}/datasets/${d.id}`}
                        title={d.name}
                        className="block max-w-64 min-w-48 truncate rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        {d.name}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <div className="max-w-96 min-w-64 truncate text-muted-foreground" title={d.description ?? undefined}>
                        {d.description}
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatCount(d.fieldCount)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCount(d.recordCount)}</TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{formatDate(d.updatedAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            )}
          </Table>
        </TableFrame>
        {list?.length === 200 && <p className="text-sm text-muted-foreground">Showing the first 200 datasets by name.</p>}
      </>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-6">
      {org.data && <title>{`Datasets - ${org.data.name} - DataBridge`}</title>}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className={pageTitle}>Datasets</h1>
          <p className="text-sm text-muted-foreground">The fields each import is checked against.</p>
        </div>
        {manager && (
          <Link href={newHref} className={cn(buttonVariants(), "h-11 w-full md:h-8 md:w-auto")}>
            Create dataset
          </Link>
        )}
      </div>
      {content}
    </div>
  );
}
