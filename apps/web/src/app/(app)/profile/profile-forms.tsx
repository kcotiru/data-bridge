"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod/mini";
import { FieldSkeleton, FormField, useInvalidSubmitStatus } from "@/components/form-field";
import { Spinner } from "@/components/spinner";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { api, ApiError, errorCopy, validationErrors } from "@/lib/api";
import { type Me, type User, useMe } from "@/lib/auth";

const submitButton = "h-11 w-full md:h-8 md:w-auto";

const nameCopy = {
  name: (code: string) => (code === "too_big" ? "Name can be up to 100 characters." : "Enter your name."),
};
const nameSchema = z.object({ name: z.string().check(z.trim(), z.minLength(1, nameCopy.name("too_small")), z.maxLength(100, nameCopy.name("too_big"))) });

function NameCard() {
  const me = useMe();
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);
  // `values` follows ["me"], so a saved name becomes the new baseline and "Save name" disables again.
  const form = useForm<z.infer<typeof nameSchema>>({
    resolver: zodResolver(nameSchema),
    values: me.data ? { name: me.data.user.name } : undefined,
    resetOptions: { keepDirtyValues: true },
  });
  const { errors, isDirty, isSubmitting } = form.formState;
  const invalidStatus = useInvalidSubmitStatus(errors);

  const onSubmit = async (values: z.infer<typeof nameSchema>) => {
    setServerError(null);
    try {
      const { user } = await api<{ user: User }>("/auth/me", { method: "PATCH", body: JSON.stringify(values) });
      queryClient.setQueryData<Me>(["me"], (old) => old && { ...old, user });
      // "Save name" disables once the value is saved; keep focus in the form instead of dropping to <body>.
      form.setFocus("name");
      toast.success("Name saved");
    } catch (err) {
      const fields = validationErrors(err, nameCopy);
      if (fields) {
        fields.forEach(([field, message]) => form.setError(field, { message }, { shouldFocus: true }));
        invalidStatus.announce(fields[0][1]);
      } else setServerError(errorCopy(err));
    }
  };

  let body: React.ReactNode;
  if (me.isPending) {
    body = (
      <div className="flex flex-col gap-5" aria-busy="true">
        <FieldSkeleton label="Name" />
        <FieldSkeleton label="Email" className="h-4 w-48" />
      </div>
    );
  } else if (me.isError) {
    body = (
      <Alert variant="destructive">
        <AlertTitle>Couldn&apos;t load your name</AlertTitle>
        <AlertDescription>Check your connection and try again.</AlertDescription>
        <AlertAction>
          <Button variant="outline" size="sm" disabled={me.isFetching} onClick={() => me.refetch()}>
            {me.isFetching && <Spinner />}
            Try again
          </Button>
        </AlertAction>
      </Alert>
    );
  } else {
    body = (
      <FieldGroup>
        <FormField id="name" label="Name" autoComplete="name" error={errors.name?.message} {...form.register("name")} />
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">Email</span>
          <span className="text-sm wrap-anywhere">{me.data.user.email}</span>
        </div>
        {serverError && (
          <Alert variant="destructive">
            <AlertDescription>{serverError}</AlertDescription>
          </Alert>
        )}
      </FieldGroup>
    );
  }

  return (
    <form aria-labelledby="name-title" noValidate onSubmit={form.handleSubmit(onSubmit, invalidStatus.onInvalid)}>
      {invalidStatus.status}
      <Card>
        <CardHeader>
          <CardTitle id="name-title" role="heading" aria-level={2}>
            Name
          </CardTitle>
          <CardDescription>Shown to other members of your organizations.</CardDescription>
        </CardHeader>
        <CardContent>{body}</CardContent>
        {!me.isError && (
          <CardFooter className="justify-end">
            <Button type="submit" className={submitButton} disabled={!me.data || !isDirty || isSubmitting} focusableWhenDisabled={isSubmitting}>
              {isSubmitting && <Spinner />}
              {isSubmitting ? "Saving..." : "Save name"}
            </Button>
          </CardFooter>
        )}
      </Card>
    </form>
  );
}

const tooLong = "Use at most 200 characters.";
const passwordCopy = {
  currentPassword: (code: string) => (code === "too_big" ? tooLong : "Enter your current password."),
  newPassword: (code: string) => (code === "too_big" ? tooLong : "Use at least 8 characters."),
};
const passwordSchema = z
  .object({
    currentPassword: z.string().check(z.minLength(1, passwordCopy.currentPassword("too_small")), z.maxLength(200, tooLong)),
    newPassword: z.string().check(z.minLength(8, passwordCopy.newPassword("too_small")), z.maxLength(200, passwordCopy.newPassword("too_big"))),
    confirm: z.string(),
  })
  .check(z.refine((v) => v.confirm === v.newPassword, { path: ["confirm"], message: "Passwords don't match." }));
type PasswordValues = z.infer<typeof passwordSchema>;

function PasswordCard() {
  const [serverError, setServerError] = useState<string | null>(null);
  const form = useForm<PasswordValues>({
    resolver: zodResolver(passwordSchema),
    defaultValues: { currentPassword: "", newPassword: "", confirm: "" },
  });
  const { errors, isSubmitting } = form.formState;
  const invalidStatus = useInvalidSubmitStatus(errors);

  const onSubmit = async ({ currentPassword, newPassword }: PasswordValues) => {
    setServerError(null);
    try {
      await api("/auth/me/password", { method: "POST", body: JSON.stringify({ currentPassword, newPassword }) });
    } catch (err) {
      const fields = validationErrors(err, passwordCopy);
      if (err instanceof ApiError && err.code === "INVALID_CREDENTIALS") {
        form.resetField("currentPassword");
        form.setError("currentPassword", { message: "Current password is incorrect." }, { shouldFocus: true });
        invalidStatus.announce("Current password is incorrect.");
      } else if (fields) {
        fields.forEach(([field, message], i) => form.setError(field, { message }, { shouldFocus: i === 0 }));
        invalidStatus.announce(fields[0][1]);
      } else {
        setServerError(errorCopy(err));
      }
      return;
    }
    form.reset();
    toast.success("Password changed", { description: "You've been logged out on other devices." });
  };

  return (
    <form aria-labelledby="password-title" noValidate onSubmit={form.handleSubmit(onSubmit, invalidStatus.onInvalid)}>
      {invalidStatus.status}
      <Card>
        <CardHeader>
          <CardTitle id="password-title" role="heading" aria-level={2}>
            Password
          </CardTitle>
          <CardDescription>Changing it logs you out everywhere else.</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <FormField
              id="current-password"
              label="Current password"
              type="password"
              autoComplete="current-password"
              error={errors.currentPassword?.message}
              {...form.register("currentPassword")}
            />
            <FormField
              id="new-password"
              label="New password"
              type="password"
              autoComplete="new-password"
              help="At least 8 characters."
              error={errors.newPassword?.message}
              {...form.register("newPassword")}
            />
            <FormField
              id="confirm-password"
              label="Confirm new password"
              type="password"
              autoComplete="new-password"
              error={errors.confirm?.message}
              {...form.register("confirm")}
            />
            {serverError && (
              <Alert variant="destructive">
                <AlertDescription>{serverError}</AlertDescription>
              </Alert>
            )}
          </FieldGroup>
        </CardContent>
        <CardFooter className="justify-end">
          <Button type="submit" className={submitButton} disabled={isSubmitting} focusableWhenDisabled>
            {isSubmitting && <Spinner />}
            {isSubmitting ? "Changing password..." : "Change password"}
          </Button>
        </CardFooter>
      </Card>
    </form>
  );
}

export function ProfileForms() {
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Profile</h1>
        <p className="text-sm text-muted-foreground">Your name and password.</p>
      </div>
      <NameCard />
      <PasswordCard />
    </div>
  );
}
