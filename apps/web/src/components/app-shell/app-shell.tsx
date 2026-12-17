"use client";

import { ArrowRightLeft } from "lucide-react";
import { Spinner } from "@/components/spinner";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ApiError } from "@/lib/api";
import { homeOrgId, useMe } from "@/lib/auth";
import { AppSidebar } from "./app-sidebar";
import { OrgSwitcher } from "./org-switcher";
import { UserMenu } from "./user-menu";

const topBar = "sticky top-0 z-10 flex h-14 items-center gap-2 border-b bg-background px-4";

function SkipLink() {
  return (
    <a
      href="#content"
      className="sr-only rounded-lg bg-background text-sm font-medium focus:not-sr-only focus:px-3 focus:py-2 focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:ring-3 focus:ring-ring/50"
    >
      Skip to content
    </a>
  );
}

/**
 * Sidebar, top bar and main#content. `orgId` comes from the route; without one (`/profile`) the
 * links point at the user's home org, and a user with no memberships gets the top bar only.
 */
export function AppShell({ orgId: routeOrgId, defaultOpen, children }: {
  orgId?: string;
  defaultOpen: boolean;
  children: React.ReactNode;
}) {
  const me = useMe();
  const orgId = routeOrgId ?? (me.data ? homeOrgId(me.data) : null);
  const failed = me.isError && !(me.error instanceof ApiError && me.error.status === 401);

  const main = (
    <main id="content" tabIndex={-1} className="flex-1 p-4 outline-none md:p-6">
      {failed && (
        <Alert variant="destructive" className="mb-6">
          <AlertTitle>Couldn&apos;t load your account</AlertTitle>
          <AlertDescription>Check your connection and try again.</AlertDescription>
          <AlertAction>
            <Button variant="outline" size="sm" disabled={me.isFetching} onClick={() => me.refetch()}>
              {me.isFetching && <Spinner />}
              Try again
            </Button>
          </AlertAction>
        </Alert>
      )}
      {children}
    </main>
  );

  if (me.data && !orgId) {
    return (
      <div className="flex min-h-svh flex-col">
        <SkipLink />
        <header className={topBar}>
          <span className="flex items-center gap-2 text-sm font-semibold">
            <ArrowRightLeft className="size-4" aria-hidden="true" />
            DataBridge
          </span>
          <div className="ml-auto">
            <UserMenu user={me.data.user} />
          </div>
        </header>
        {main}
      </div>
    );
  }

  return (
    // The sidebar's collapsed-icon tooltips are the only tooltips; the provider lives here to keep them off the auth pages' bundle.
    <TooltipProvider>
      <SidebarProvider defaultOpen={defaultOpen}>
        <SkipLink />
        <AppSidebar orgId={orgId} />
        {/* min-w-0: as a flex item the inset would otherwise grow to a wide table's min-content and
            scroll the whole page at 768 with the sidebar open; tables scroll in their own frame instead. */}
        <SidebarInset className="min-w-0">
          <header className={topBar}>
            <SidebarTrigger className="size-11 md:size-9" />
            <Separator orientation="vertical" className="data-vertical:h-4 data-vertical:self-center" />
            <OrgSwitcher me={me.data} orgId={orgId} />
            <div className="ml-auto shrink-0">
              <UserMenu user={me.data?.user} />
            </div>
          </header>
          {main}
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}
