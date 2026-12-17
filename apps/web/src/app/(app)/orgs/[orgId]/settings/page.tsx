"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod/mini";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FieldSkeleton, FormField, useInvalidSubmitStatus } from "@/components/form-field";
import { LoadError } from "@/components/members/parts";
import { pageTitle } from "@/components/public-column";
import { Spinner } from "@/components/spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { api, apiPath, errorCopy, isApiError, validationErrors } from "@/lib/api";
import { type Org, useMe, useMembers, useOrg } from "@/lib/auth";
import { canRename, isLastOwner, roles } from "@/lib/roles";

const button = "h-11 w-full md:h-8 md:w-auto";

const nameCopy = {
  name: (code: string) => (code === "too_big" ? "Name can be up to 100 characters." : "Enter a name."),
};
const nameSchema = z.object({ name: z.string().check(z.trim(), z.minLength(1, nameCopy.name("too_small")), z.maxLength(100, nameCopy.name("too_big"))) });

function Header() {
  return (
    <div>
      <h1 className={pageTitle}>Settings</h1>
      <p className="text-sm text-muted-foreground">Organization details and membership.</p>
    </div>
  );
}

function CardHeading({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <CardTitle id={id} role="heading" aria-level={2}>
      {children}
    </CardTitle>
  );
}

function LeaveSkeleton() {
  return (
    <Card aria-busy="true">
      <CardHeader>
        <CardHeading id="leave-title">Leave organization</CardHeading>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-full" />
      </CardContent>
      <CardFooter className="justify-end">
        <Skeleton className="h-11 w-full md:h-8 md:w-40" />
      </CardFooter>
    </Card>
  );
}

function RoleValue({ org }: { org: Org }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium">Your role</span>
      <span className="text-sm">{roles[org.role].label}</span>
    </div>
  );
}

function OrganizationCard({ org }: { org: Org }) {
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);
  // `values` follows ["org", orgId], so a saved name becomes the new baseline and "Save name" disables again.
  const form = useForm<z.infer<typeof nameSchema>>({
    resolver: zodResolver(nameSchema),
    values: { name: org.name },
    resetOptions: { keepDirtyValues: true },
  });
  const { errors, isDirty, isSubmitting } = form.formState;
  const invalidStatus = useInvalidSubmitStatus(errors);

  if (!canRename(org.role)) {
    return (
      <Card aria-labelledby="org-title" role="region">
        <CardHeader>
          <CardHeading id="org-title">Organization</CardHeading>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium">Name</span>
              <span className="text-sm wrap-anywhere">{org.name}</span>
              <span className="text-sm text-muted-foreground">Only owners can rename the organization.</span>
            </div>
            <RoleValue org={org} />
          </FieldGroup>
        </CardContent>
      </Card>
    );
  }

  const onSubmit = async (values: z.infer<typeof nameSchema>) => {
    setServerError(null);
    try {
      const updated = await api<Org>(apiPath`/orgs/${org.id}`, { method: "PATCH", body: JSON.stringify(values) });
      queryClient.setQueryData<Org>(["org", org.id], updated);
      // The org switcher shows the name from ["me"].
      void queryClient.invalidateQueries({ queryKey: ["org", org.id] });
      void queryClient.invalidateQueries({ queryKey: ["me"] });
      // "Save name" disables once the name is saved; keep focus in the form instead of dropping to <body>.
      form.setFocus("name");
      toast.success("Organization renamed");
    } catch (err) {
      const fields = validationErrors(err, nameCopy);
      if (fields) {
        fields.forEach(([field, message]) => form.setError(field, { message }, { shouldFocus: true }));
        invalidStatus.announce(fields[0][1]);
        return;
      }
      setServerError(errorCopy(err));
      // A 403 means the role changed: the refetch hides the form.
      if (isApiError(err, 403)) void queryClient.invalidateQueries({ queryKey: ["org", org.id] });
    }
  };

  return (
    <form aria-labelledby="org-title" noValidate onSubmit={form.handleSubmit(onSubmit, invalidStatus.onInvalid)}>
      {invalidStatus.status}
      <Card>
        <CardHeader>
          <CardHeading id="org-title">Organization</CardHeading>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <FormField
              id="org-name"
              label="Name"
              autoComplete="organization"
              maxLength={100}
              error={errors.name?.message}
              {...form.register("name")}
            />
            <RoleValue org={org} />
            {serverError && (
              <Alert variant="destructive">
                <AlertDescription>{serverError}</AlertDescription>
              </Alert>
            )}
          </FieldGroup>
        </CardContent>
        <CardFooter className="justify-end">
          <Button type="submit" className={button} disabled={!isDirty || isSubmitting} focusableWhenDisabled={isSubmitting}>
            {isSubmitting && <Spinner />}
            {isSubmitting ? "Saving..." : "Save name"}
          </Button>
        </CardFooter>
      </Card>
    </form>
  );
}

function LeaveCard({ org, userId }: { org: Org; userId: string }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const owner = org.role === "OWNER";
  // Only owners can be the last owner, so only they need the list.
  const members = useMembers(org.id, owner);
  const [open, setOpen] = useState(false);
  // Drop the left org's cached data once this page unmounts. Removing it while this page still observes
  // it would refetch, and flash a 404 error before the navigation lands.
  const left = useRef(false);
  useEffect(
    () => () => {
      if (!left.current) return;
      for (const key of ["org", "members", "invitations"]) queryClient.removeQueries({ queryKey: [key, org.id] });
    },
    [queryClient, org.id],
  );

  const leave = useMutation({
    mutationFn: () => api<void>(apiPath`/orgs/${org.id}/members/${userId}`, { method: "DELETE" }),
    onSuccess: () => {
      left.current = true;
      toast.success(`You left ${org.name}`);
      void queryClient.invalidateQueries({ queryKey: ["me"] });
      router.replace("/");
    },
    onError: (err) => {
      if (isApiError(err, 409, "LAST_OWNER")) void queryClient.invalidateQueries({ queryKey: ["members", org.id] });
    },
  });

  if (owner && members.isPending) return <LeaveSkeleton />;

  // If the list failed, isLastOwner is unknown: Leave stays enabled and the API's 409 is the backstop.
  const blocked = owner && !!members.data && isLastOwner(org.role, members.data);
  const lastOwner = isApiError(leave.error, 409, "LAST_OWNER");

  return (
    <Card role="region" aria-labelledby="leave-title">
      <CardHeader>
        <CardHeading id="leave-title">Leave organization</CardHeading>
        <CardDescription className="wrap-anywhere">
          You&apos;ll lose access to {org.name}&apos;s datasets and imports. To come back you need a new invitation.
        </CardDescription>
      </CardHeader>
      {blocked && (
        <CardContent>
          <p id="leave-reason" className="text-sm text-muted-foreground">
            You&apos;re the only owner. Make someone else an owner on the{" "}
            <Link href={`/orgs/${org.id}/members`} className="rounded-sm underline underline-offset-3 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 outline-none">
              Members page
            </Link>{" "}
            before you leave.
          </p>
        </CardContent>
      )}
      <CardFooter className="justify-end">
        {/* Design-system section 15: visible but disabled for the last owner, with the reason linked. */}
        <Button
          variant="outline"
          className={button}
          disabled={blocked}
          focusableWhenDisabled={blocked}
          aria-describedby={blocked ? "leave-reason" : undefined}
          onClick={() => {
            leave.reset();
            setOpen(true);
          }}
        >
          Leave organization
        </Button>
      </CardFooter>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Leave ${org.name}?`}
        description="You'll lose access right away. Imports you started stay in the organization."
        confirmLabel="Leave organization"
        busyLabel="Leaving..."
        busy={leave.isPending}
        error={
          leave.isError
            ? lastOwner
              ? "You're the only owner. Make someone else an owner before you leave."
              : errorCopy(leave.error)
            : null
        }
        confirmDisabled={lastOwner}
        onConfirm={() => leave.mutate()}
      />
    </Card>
  );
}

export default function SettingsPage({ params }: PageProps<"/orgs/[orgId]/settings">) {
  const { orgId } = use(params);
  const queryClient = useQueryClient();
  const org = useOrg(orgId, { refetchOnMount: false });
  const me = useMe();

  let body: React.ReactNode;
  if (org.isError) {
    body = (
      <LoadError
        title="Couldn't load settings"
        retrying={org.isFetching}
        onRetry={() => void queryClient.invalidateQueries({ queryKey: ["org", orgId] })}
      />
    );
  } else if (!org.data || !me.data) {
    body = (
      <>
        <Card aria-busy="true">
          <CardHeader>
            <CardHeading id="org-title">Organization</CardHeading>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <FieldSkeleton label="Name" />
            <FieldSkeleton label="Your role" className="h-4 w-24" />
          </CardContent>
        </Card>
        <LeaveSkeleton />
      </>
    );
  } else {
    body = (
      <>
        <title>{`Settings - ${org.data.name} - DataBridge`}</title>
        <OrganizationCard org={org.data} />
        <LeaveCard org={org.data} userId={me.data.user.id} />
      </>
    );
  }

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <Header />
      {body}
    </div>
  );
}
