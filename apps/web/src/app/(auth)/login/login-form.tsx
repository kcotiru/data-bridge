"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Lock } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod/mini";
import { FieldSkeleton, FormField, useInvalidSubmitStatus } from "@/components/form-field";
import { authButton, pageTitle, PublicColumn, textLink } from "@/components/public-column";
import { Spinner } from "@/components/spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { api, ApiError, errorCopy } from "@/lib/api";
import { inviteTokenFrom, useInvite } from "@/lib/auth";
import { safeNext } from "@/lib/safe-next";

// Maximums mirror the API's login schema, so an over-long value gets field copy, not a generic alert.
const schema = z.object({
  email: z.pipe(
    z.string().check(z.trim(), z.minLength(1, "Enter your email address.")),
    z.email("Enter a valid email address.").check(z.maxLength(254, "Enter a valid email address.")),
  ),
  password: z.string().check(z.minLength(1, "Enter your password."), z.maxLength(200, "Use at most 200 characters.")),
});
type Values = z.infer<typeof schema>;

export function LoginForm({ next: rawNext }: { next: string | null }) {
  const next = safeNext(rawNext);
  const invite = useInvite(inviteTokenFrom(next));
  const locked = invite.data?.status === "PENDING" ? invite.data : null;
  const [serverError, setServerError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: "", password: "" } });
  const { errors, isSubmitting } = form.formState;
  const invalidStatus = useInvalidSubmitStatus(errors);

  const lockedEmail = locked?.email;
  useEffect(() => {
    if (!lockedEmail) return;
    form.setValue("email", lockedEmail);
    form.setFocus("password");
  }, [lockedEmail, form]);

  const onSubmit = async (values: Values) => {
    setServerError(null);
    try {
      await api("/auth/login", { method: "POST", body: JSON.stringify(values), redirectOn401: false });
    } catch (err) {
      if (err instanceof ApiError && err.code === "INVALID_CREDENTIALS") {
        setServerError("Email or password is incorrect.");
        form.resetField("password");
        form.setFocus("password");
      } else {
        setServerError(errorCopy(err));
      }
      return;
    }
    setLeaving(true);
    // `/` resolves the post-login target (lastOrgId, first membership or the no-organization state). A full load:
    // the client router may hold a prefetch of `/` made while logged out (the proxy's redirect back to /login),
    // and a full load also drops the logged-out query cache.
    window.location.replace(next ?? "/");
  };

  const busy = isSubmitting || leaving;
  const nextQuery = next ? `?next=${encodeURIComponent(next)}` : "";

  return (
    <PublicColumn>
      <CardHeader>
        <h1 className={pageTitle}>{locked ? `Log in to join ${locked.orgName}` : "Log in to DataBridge"}</h1>
        <CardDescription>
          {locked ? "Log in with the invited email to accept your invitation." : "Enter your email and password."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={form.handleSubmit(onSubmit, invalidStatus.onInvalid)} noValidate>
          {invalidStatus.status}
          <FieldGroup>
            {invite.isLoading ? (
              <FieldSkeleton label="Email" />
            ) : (
              <FormField
                id="email"
                label="Email"
                type="email"
                autoComplete="email"
                autoFocus={!locked}
                readOnly={!!locked}
                className={locked ? "bg-muted" : undefined}
                trailing={locked && <Lock aria-hidden="true" />}
                help={locked && "This invitation is for this email."}
                error={errors.email?.message}
                {...form.register("email")}
              />
            )}
            <FormField
              id="password"
              label="Password"
              type="password"
              autoComplete="current-password"
              error={errors.password?.message}
              {...form.register("password")}
            />
            {serverError && (
              <Alert variant="destructive">
                <AlertDescription>{serverError}</AlertDescription>
              </Alert>
            )}
            <Button type="submit" className={authButton} disabled={busy} focusableWhenDisabled>
              {busy && <Spinner />}
              {busy ? "Logging in..." : "Log in"}
            </Button>
            <p className="text-sm text-muted-foreground">
              No account?{" "}
              <Link href={`/register${nextQuery}`} className={textLink}>
                Create one
              </Link>
            </p>
          </FieldGroup>
        </form>
      </CardContent>
    </PublicColumn>
  );
}
