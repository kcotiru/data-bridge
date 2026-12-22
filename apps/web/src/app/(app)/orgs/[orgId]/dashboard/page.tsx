"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { use } from "react";
import { ActivityChart, RecentImports, StatTiles } from "@/components/dashboard/dashboard";
import type { Dashboard } from "@/components/dashboard/logic";
import { timeZone } from "@/components/imports/logic";
import { LoadError } from "@/components/members/parts";
import { pageTitle } from "@/components/public-column";
import { buttonVariants } from "@/components/ui/button";
import { api, apiPath } from "@/lib/api";
import { useOrg } from "@/lib/auth";
import { cn } from "@/lib/utils";

/** `/orgs/[orgId]/dashboard` (brief section 4): the landing page after login, register, invite and org switch. */
export default function DashboardPage({ params }: PageProps<"/orgs/[orgId]/dashboard">) {
  const { orgId } = use(params);
  const org = useOrg(orgId, { refetchOnMount: false });
  const dashboard = useQuery({
    queryKey: ["dashboard", orgId],
    queryFn: () => api<Dashboard>(`${apiPath`/orgs/${orgId}/dashboard`}?tz=${encodeURIComponent(timeZone())}`),
    // Every 10 s only while an import is queued or processing; never after an error.
    refetchInterval: (q) => (!q.state.error && (q.state.data?.totals.inProgress ?? 0) > 0 ? 10_000 : false),
  });
  const data = dashboard.data;
  const newHref = `/orgs/${orgId}/imports/new`;

  return (
    <div className="mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-6">
      {org.data && <title>{`Dashboard - ${org.data.name} - DataBridge`}</title>}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className={pageTitle}>Dashboard</h1>
          <p className="truncate text-sm text-muted-foreground" title={org.data?.name}>
            Imports in {org.data?.name ?? "this organization"}.
          </p>
        </div>
        <Link href={newHref} className={cn(buttonVariants(), "h-11 w-full md:h-8 md:w-auto")}>
          New import
        </Link>
      </div>
      {dashboard.isError && !data ? (
        <LoadError title="Couldn't load the dashboard" retrying={dashboard.isFetching} onRetry={() => void dashboard.refetch()} />
      ) : (
        <>
          <StatTiles totals={data?.totals} />
          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <ActivityChart activity={data?.activity} newHref={newHref} />
            <RecentImports orgId={orgId} recent={data?.recent} />
          </div>
        </>
      )}
    </div>
  );
}
