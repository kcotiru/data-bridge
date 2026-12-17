"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
import { api, ApiError, errorCopy, validationErrors } from "@/lib/api";
import { inviteTokenFrom, useInvite } from "@/lib/auth";
import { safeNext } from "@/lib/safe-next";

const copy = {
  name: (code: string) => (code === "too_big" ? "Name can be up to 100 characters." : "Enter your name."),
  email: () => "Enter a valid email address.",
  password: (code: string) => (code === "too_big" ? "Use at most 200 characters." : "Use at least 8 characters."),
};

const schema = z.object({
  name: z.string().check(z.trim(), z.minLength(1, copy.name("too_small")), z.maxLength(100, copy.name("too_big"))),
  email: z.pipe(z.string().check(z.trim()), z.email(copy.email()).check(z.maxLength(254, copy.email()))),
  password: z.string().check(z.minLength(8, copy.password("too_small")), z.maxLength(200, copy.password("too_big"))),
});
type Values = z.infer<typeof schema>;

export function RegisterForm({ next: rawNext }: { next: string | null }) {
  const next = safeNext(rawNext);
  const invite = useInvite(inviteTokenFrom(next));
  const locked = invite.data?.status === "PENDING" ? invite.data : null;
  const router = useRouter();
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: "", email: "", password: "" } });
  const { errors, isSubmitting } = form.formState;
  const invalidStatus = useInvalidSubmitStatus(errors);

  const lockedEmail = locked?.email;
  useEffect(() => {
    if (lockedEmail) form.setValue("email", lockedEmail);
  }, [lockedEmail, form]);

  const onSubmit = async (values: Values) => {
    setServerError(null);
    let orgId: string;
    try {
      ({ orgId } = await api<{ orgId: string }>("/auth/register", { method: "POST", body: JSON.stringify(values) }));
    } catch (err) {
      const fields = validationErrors(err, copy);
      if (err instanceof ApiError && err.code === "EMAIL_TAKEN") {
        form.setError("email", { type: "taken" }, { shouldFocus: true });
        invalidStatus.announce("An account with this email already exists.");
      } else if (fields) {
        fields.forEach(([field, message], i) => form.setError(field, { message }, { shouldFocus: i === 0 }));
        invalidStatus.announce(fields[0][1]);
      } else {
        setServerError(errorCopy(err));
      }
      return;
    }
    setLeaving(true);
    queryClient.clear();
    router.replace(next ?? `/orgs/${orgId}/dashboard`);
  };

  const busy = isSubmitting || leaving;
  const nextQuery = next ? `?next=${encodeURIComponent(next)}` : "";
  const emailError =
    errors.email?.type === "taken" ? (
      <>
        An account with this email already exists.{" "}
        <Link href={`/login${nextQuery}`} className={textLink}>
          Log in instead
        </Link>
      </>
    ) : (
      errors.email?.message
    );

  return (
    <PublicColumn>
      <CardHeader>
        <h1 className={pageTitle}>{locked ? `Create an account to join ${locked.orgName}` : "Create your account"}</h1>
        <CardDescription>
          {locked
            ? "You'll also get your own workspace. Use the invited email to accept."
            : "You'll get your own workspace, which you can rename later."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={form.handleSubmit(onSubmit, invalidStatus.onInvalid)} noValidate>
          {invalidStatus.status}
          <FieldGroup>
            <FormField
              id="name"
              label="Name"
              autoComplete="name"
              autoFocus
              error={errors.name?.message}
              {...form.register("name")}
            />
            {invite.isLoading ? (
              <FieldSkeleton label="Email" />
            ) : (
              <FormField
                id="email"
                label="Email"
                type="email"
                autoComplete="email"
                readOnly={!!locked}
                className={locked ? "bg-muted" : undefined}
                trailing={locked && <Lock aria-hidden="true" />}
                help={locked && "This invitation is for this email."}
                error={emailError}
                {...form.register("email")}
              />
            )}
            <FormField
              id="password"
              label="Password"
              type="password"
              autoComplete="new-password"
              help="At least 8 characters."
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
              {busy ? "Creating account..." : "Create account"}
            </Button>
            <p className="text-sm text-muted-foreground">
              Already have an account?{" "}
              <Link href={`/login${nextQuery}`} className={textLink}>
                Log in
              </Link>
            </p>
          </FieldGroup>
        </form>
      </CardContent>
    </PublicColumn>
  );
}
