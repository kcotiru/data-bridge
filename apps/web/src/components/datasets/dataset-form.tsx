"use client";

import Link from "next/link";
import type { UseFormReturn } from "react-hook-form";
import { FieldSkeleton, FormField } from "@/components/form-field";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, isApiError } from "@/lib/api";
import { type DatasetFormValues, serverErrors } from "./schema";

export const FIELDS_ALERT_COPY = "Check the fields: each needs a label and a unique key.";

/**
 * NAME_TAKEN and VALIDATION_FAILED (zod issues) for the create form and the Schema tab: sets the field
 * errors, focuses the first and announces it. "alert": part of a 400 has no field to show on (duplicate
 * keys, count), so the caller shows FIELDS_ALERT_COPY. null: neither error, the caller handles it.
 */
export function showFormError(
  form: UseFormReturn<DatasetFormValues>,
  announce: (message: string) => void,
  err: unknown,
  orgName: string,
): "shown" | "alert" | null {
  if (isApiError(err, 409, "NAME_TAKEN")) {
    const message = `Another dataset in ${orgName} already uses this name.`;
    form.setError("name", { message }, { shouldFocus: true });
    announce(message);
    return "shown";
  }
  if (!isApiError(err, 400, "VALIDATION_FAILED")) return null;
  const mapped = serverErrors((err as ApiError).details);
  mapped.fields.forEach(([path, message], i) => form.setError(path, { message }, { shouldFocus: i === 0 }));
  if (mapped.fields.length > 0) announce(mapped.fields[0][1]);
  return mapped.other || mapped.fields.length === 0 ? "alert" : "shown";
}

export function CardHeading({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <CardTitle id={id} role="heading" aria-level={2}>
      {children}
    </CardTitle>
  );
}

/** "Datasets / {current}"; a skeleton while the dataset name loads. */
export function DatasetsBreadcrumb({ orgId, children }: { orgId: string; children: string | undefined }) {
  return (
    <Breadcrumb>
      <BreadcrumbList>
        <BreadcrumbItem>
          <BreadcrumbLink
            render={<Link href={`/orgs/${orgId}/datasets`} />}
            className="rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Datasets
          </BreadcrumbLink>
        </BreadcrumbItem>
        <BreadcrumbSeparator />
        <BreadcrumbItem className="min-w-0">
          {children === undefined ? (
            <Skeleton className="h-4 w-32" />
          ) : (
            <BreadcrumbPage className="truncate" title={children}>
              {children}
            </BreadcrumbPage>
          )}
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );
}

/** Name and description. The card keeps the form width rule, max-w-2xl, inside the wider dataset form. */
export function DetailsCard({ form, autoFocus }: { form: UseFormReturn<DatasetFormValues>; autoFocus?: boolean }) {
  const { errors } = form.formState;
  const descriptionError = errors.description?.message;
  return (
    <Card role="region" aria-labelledby="details-title" className="max-w-2xl">
      <CardHeader>
        <CardHeading id="details-title">Details</CardHeading>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <FormField
            id="dataset-name"
            label="Name"
            maxLength={100}
            autoComplete="off"
            autoFocus={autoFocus}
            error={errors.name?.message}
            {...form.register("name")}
          />
          <Field data-invalid={descriptionError ? true : undefined}>
            <FieldLabel htmlFor="dataset-description">Description</FieldLabel>
            <Textarea
              id="dataset-description"
              rows={3}
              maxLength={1000}
              aria-invalid={descriptionError ? true : undefined}
              aria-describedby={descriptionError ? "dataset-description-error" : "dataset-description-help"}
              {...form.register("description")}
            />
            <FieldDescription id="dataset-description-help">Optional. Up to 1,000 characters.</FieldDescription>
            {descriptionError && (
              <FieldError id="dataset-description-error" role={undefined}>
                {descriptionError}
              </FieldError>
            )}
          </Field>
        </FieldGroup>
      </CardContent>
    </Card>
  );
}

/** Details and Fields while the org (create) or the dataset (Schema tab) loads. */
export function FormSkeleton({ rows, bar }: { rows: number; bar: boolean }) {
  return (
    <div aria-busy="true" className="flex max-w-5xl flex-col gap-6">
      <Card className="max-w-2xl">
        <CardHeader>
          <CardHeading id="details-title">Details</CardHeading>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <FieldSkeleton label="Name" />
          <FieldSkeleton label="Description" className="h-16 w-full" />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardHeading id="fields-title">Fields</CardHeading>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {Array.from({ length: rows }, (_, i) => (
            <Skeleton key={i} className={rows === 1 ? "h-64 w-full sm:h-44 xl:h-8" : "h-8 w-full"} />
          ))}
        </CardContent>
      </Card>
      {bar && (
        <div className="flex gap-2 border-t py-3 sm:justify-end">
          <Skeleton className="h-11 flex-1 sm:h-8 sm:w-20 sm:flex-none" />
          <Skeleton className="h-11 flex-1 sm:h-8 sm:w-32 sm:flex-none" />
        </div>
      )}
    </div>
  );
}
