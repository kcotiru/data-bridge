"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Ban, CalendarX, CircleCheck, Link2Off, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { authButton, pageTitle, PublicColumn } from "@/components/public-column";
import { Spinner } from "@/components/spinner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api, apiPath, errorCopy, isApiError as is, NETWORK_COPY } from "@/lib/api";
import {
  type InviteOverride,
  type InviteState,
  pickInviteState,
  useInvite,
  useLogout,
  useMe,
  validInviteToken,
} from "@/lib/auth";
import { roles } from "@/lib/roles";
import { cn } from "@/lib/utils";

type Unavailable = Extract<InviteState, "EXPIRED" | "REVOKED" | "ACCEPTED" | InviteOverride>;

const unavailable: Record<Unavailable, { icon: LucideIcon; title: (orgName: string) => string; body: string }> = {
  EXPIRED: {
    icon: CalendarX,
    title: () => "This invitation has expired",
    body: "Ask the person who invited you for a new link.",
  },
  REVOKED: {
    icon: Ban,
    title: () => "This invitation was revoked",
    body: "Ask the person who invited you for a new link if you still need access.",
  },
  ACCEPTED: {
    icon: CircleCheck,
    title: () => "This invitation has already been used",
    body: "Each link works once. If you accepted it, the organization is in your organization menu.",
  },
  gone: {
    icon: Link2Off,
    title: () => "This invitation can no longer be used",
    body: "It may have expired, been revoked or been used. Ask the person who invited you for a new link.",
  },
  member: {
    icon: Users,
    title: (orgName) => `You're already a member of ${orgName}`,
    body: "Open it from the organization menu at the top of the page.",
  },
  invalid: {
    icon: Link2Off,
    title: () => "This invitation link isn't valid",
    body: "Check that you copied the whole link, or ask for a new one.",
  },
};
const isUnavailable = (state: InviteState): state is Unavailable => Object.hasOwn(unavailable, state);

function LinkButton({ href, variant = "default", disabled, children }: {
  href: string;
  variant?: "default" | "outline" | "ghost";
  disabled?: boolean;
  children: React.ReactNode;
}) {
  if (disabled) return <Button variant={variant} className={authButton} disabled>{children}</Button>;
  return <Link href={href} className={cn(buttonVariants({ variant }), authButton)}>{children}</Link>;
}

export function InviteCard({ token: rawToken }: { token: string }) {
  // Validated before any call: a token that isn't url-safe base64 is an invalid link.
  const token = validInviteToken(rawToken);
  const invite = useInvite(token);
  const me = useMe({ redirectOn401: false });
  const logout = useLogout();
  const queryClient = useQueryClient();
  const router = useRouter();
  const [override, setOverride] = useState<InviteOverride | null>(null);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const pending = invite.data?.status === "PENDING" ? invite.data : null;

  // The only call that accepts. Fired by the button, never by an effect or on load.
  const accept = useMutation({
    mutationFn: () => api<{ orgId: string }>(apiPath`/invitations/${token!}/accept`, { method: "POST", redirectOn401: false }),
    onMutate: () => setAcceptError(null),
    onSuccess: ({ orgId }) => {
      queryClient.invalidateQueries({ queryKey: ["me"] });
      toast.success(`You joined ${pending?.orgName}`);
      router.replace(`/orgs/${orgId}/dashboard`);
    },
    onError: (err) => {
      if (is(err, 410)) setOverride("gone");
      else if (is(err, 409, "ALREADY_MEMBER")) setOverride("member");
      else if (is(err, 404)) setOverride("invalid");
      // Both re-read the session: a different user gives Email mismatch, none gives Logged out.
      else if (is(err, 403, "EMAIL_MISMATCH") || is(err, 401)) me.refetch();
      else setAcceptError(errorCopy(err));
    },
  });

  const state = pickInviteState(token ? invite : null, me, override);
  const loggedIn = me.isSuccess;

  // A state change without navigation moves focus to the new heading, so screen readers hear it.
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef<InviteState | null>(null);
  useEffect(() => {
    if (state === "loading") return;
    if (shown.current !== null && shown.current !== state) heading.current?.focus();
    shown.current = state;
  }, [state]);

  if (state === "loading") {
    return (
      <PublicColumn busy>
        <CardHeader className="gap-2">
          <Skeleton className="h-8 w-3/4" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="mt-3 h-11 w-full md:h-8" />
        </CardContent>
      </PublicColumn>
    );
  }

  const h1 = (text: string) => (
    <h1 ref={heading} tabIndex={-1} className={cn(pageTitle, "outline-none")}>
      {text}
    </h1>
  );

  if (state === "previewError") {
    return (
      <PublicColumn>
        <CardHeader>{h1("Invitation")}</CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Alert variant="destructive">
            <AlertTitle>Couldn&apos;t load this invitation</AlertTitle>
            <AlertDescription>Check your connection and try again.</AlertDescription>
          </Alert>
          <Button variant="outline" className={authButton} disabled={invite.isFetching} onClick={() => invite.refetch()}>
            {invite.isFetching && <Spinner />}
            Try again
          </Button>
        </CardContent>
      </PublicColumn>
    );
  }

  if (isUnavailable(state) || !pending) {
    const { icon: Icon, title, body } = unavailable[isUnavailable(state) ? state : "invalid"];
    return (
      <PublicColumn>
        <CardHeader className="gap-3">
          <Icon className="size-6 text-muted-foreground" aria-hidden="true" />
          {h1(title(pending?.orgName ?? "this organization"))}
          <CardDescription>{body}</CardDescription>
        </CardHeader>
        <CardContent>
          {loggedIn ? (
            <LinkButton href="/">Go to my dashboard</LinkButton>
          ) : (
            <LinkButton href="/login">Log in</LinkButton>
          )}
        </CardContent>
      </PublicColumn>
    );
  }

  const role = roles[pending.role];
  const invitedAs = `You've been invited to join ${pending.orgName} as ${role.article} ${role.label}.`;
  const details = (
    <dl className="flex flex-col gap-3 text-sm">
      <div>
        <dt className="text-muted-foreground">Invited email</dt>
        <dd className="font-medium wrap-anywhere">{pending.email}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">Role</dt>
        <dd className="font-medium">{role.label}</dd>
        <dd className="text-muted-foreground">{role.description}</dd>
      </div>
    </dl>
  );

  if (state === "mismatch") {
    const busy = logout.isPending;
    return (
      <PublicColumn>
        <CardHeader>
          {h1("This invitation is for a different email")}
          <CardDescription className="wrap-anywhere">
            The invitation to join {pending.orgName} was sent to {pending.email}. You&apos;re logged in as{" "}
            {me.data?.user.email}.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm wrap-anywhere">Log out, then log in or create an account with {pending.email}.</p>
          {logout.isError && (
            <Alert variant="destructive">
              <AlertDescription>{NETWORK_COPY}</AlertDescription>
            </Alert>
          )}
          <div className="flex flex-col gap-2">
            <Button className={authButton} disabled={busy} focusableWhenDisabled onClick={() => logout.mutate()}>
              {busy && <Spinner />}
              {busy ? "Logging out..." : "Log out and continue"}
            </Button>
            <LinkButton href="/" variant="outline" disabled={busy}>
              Go to my dashboard
            </LinkButton>
          </div>
        </CardContent>
      </PublicColumn>
    );
  }

  if (state === "loggedOut") {
    const next = `?next=${encodeURIComponent(`/invite/${token}`)}`;
    return (
      <PublicColumn>
        <CardHeader>
          {h1(`Join ${pending.orgName}`)}
          <CardDescription>{invitedAs}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          {details}
          <div className="flex flex-col gap-3">
            <p className="text-sm wrap-anywhere">Log in or create an account with {pending.email} to accept.</p>
            <div className="flex flex-col gap-2">
              <LinkButton href={`/register${next}`}>Create account</LinkButton>
              <LinkButton href={`/login${next}`} variant="outline">
                Log in
              </LinkButton>
            </div>
            {me.isError && !is(me.error, 401) && (
              <p className="text-sm text-muted-foreground">Already logged in? Reload the page.</p>
            )}
          </div>
        </CardContent>
      </PublicColumn>
    );
  }

  // ready
  const busy = accept.isPending || accept.isSuccess;
  return (
    <PublicColumn>
      <CardHeader>
        {h1(`Join ${pending.orgName}`)}
        <CardDescription>{invitedAs}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {details}
        <div className="flex flex-col gap-3">
          <p className="text-sm wrap-anywhere">You&apos;re logged in as {me.data?.user.email}.</p>
          {acceptError && (
            <Alert variant="destructive">
              <AlertDescription>{acceptError}</AlertDescription>
            </Alert>
          )}
          <div className="flex flex-col gap-2">
            <Button className={authButton} disabled={busy} focusableWhenDisabled onClick={() => accept.mutate()}>
              {busy && <Spinner />}
              {busy ? "Joining..." : "Accept invitation"}
            </Button>
            <LinkButton href="/" variant="ghost" disabled={busy}>
              Not now
            </LinkButton>
          </div>
        </div>
      </CardContent>
    </PublicColumn>
  );
}
