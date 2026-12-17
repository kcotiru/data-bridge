"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { authButton, pageTitle, PublicColumn } from "@/components/public-column";
import { Spinner } from "@/components/spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { ApiError, NETWORK_COPY } from "@/lib/api";
import { homeOrgId, useLogout, useMe } from "@/lib/auth";

// `/`: sends a logged-in user to their organization, or explains that they have none.
export default function Home() {
  const me = useMe({ redirectOn401: false });
  const logout = useLogout();
  const router = useRouter();
  const loggedOut = me.error instanceof ApiError && me.error.status === 401;
  const orgId = me.data ? homeOrgId(me.data) : null;

  useEffect(() => {
    if (loggedOut) router.replace("/login");
    else if (orgId) router.replace(`/orgs/${orgId}/dashboard`);
  }, [loggedOut, orgId, router]);

  if (me.isPending || loggedOut || orgId) return <main className="min-h-svh" aria-busy="true" />;

  if (me.isError) {
    return (
      <PublicColumn>
        <CardHeader>
          <h1 className={pageTitle}>Couldn&apos;t load your account</h1>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Alert variant="destructive">
            <AlertDescription>Check your connection and try again.</AlertDescription>
          </Alert>
          <Button className={authButton} disabled={me.isFetching} onClick={() => me.refetch()}>
            {me.isFetching && <Spinner />}
            {me.isFetching ? "Trying again..." : "Try again"}
          </Button>
        </CardContent>
      </PublicColumn>
    );
  }

  const busy = logout.isPending || logout.isSuccess;
  return (
    <PublicColumn>
      <CardHeader>
        <h1 className={pageTitle}>You&apos;re not in any organization</h1>
        <CardDescription className="wrap-anywhere">
          Ask an owner or admin for an invitation link, then open it while logged in as {me.data.user.email}.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {logout.isError && (
          <Alert variant="destructive">
            <AlertDescription>{NETWORK_COPY}</AlertDescription>
          </Alert>
        )}
        <Button
          className={authButton}
          disabled={busy}
          focusableWhenDisabled
          onClick={() => logout.mutate(undefined, { onSuccess: () => router.replace("/login") })}
        >
          {busy && <Spinner />}
          {busy ? "Logging out..." : "Log out"}
        </Button>
      </CardContent>
    </PublicColumn>
  );
}
