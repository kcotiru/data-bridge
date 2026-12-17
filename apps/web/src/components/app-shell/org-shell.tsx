"use client";

import NotFound from "@/app/not-found";
import { ApiError } from "@/lib/api";
import { useOrg } from "@/lib/auth";
import { AppShell } from "./app-shell";

/** Loads `["org", orgId]` once for every page under it; a 404 (not a member) renders the not-found page. */
export function OrgShell({ orgId, defaultOpen, children }: {
  orgId: string;
  defaultOpen: boolean;
  children: React.ReactNode;
}) {
  const org = useOrg(orgId);
  if (org.error instanceof ApiError && org.error.status === 404) return <NotFound />;
  return (
    <AppShell orgId={orgId} defaultOpen={defaultOpen}>
      {children}
    </AppShell>
  );
}
