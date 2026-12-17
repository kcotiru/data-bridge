"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useEffect, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { ActionBar, barButton } from "@/components/action-bar";
import { DatasetsBreadcrumb, DetailsCard, FIELDS_ALERT_COPY, FormSkeleton, showFormError } from "@/components/datasets/dataset-form";
import { FieldEditor } from "@/components/datasets/field-editor";
import {
  blankForm,
  changes,
  type Dataset,
  datasetFormSchema,
  type DatasetFormValues,
  fieldsBody,
  firstErrorMessage,
} from "@/components/datasets/schema";
import { datasetKey } from "@/components/datasets/use-dataset";
import { useInvalidSubmitStatus } from "@/components/form-field";
import { LoadError } from "@/components/members/parts";
import { pageTitle } from "@/components/public-column";
import { Spinner } from "@/components/spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { useUnsavedChangesGuard } from "@/components/unsaved-changes-guard";
import { useAnnouncer } from "@/components/use-announcer";
import { api, apiPath, errorCopy, isApiError } from "@/lib/api";
import { useOrg } from "@/lib/auth";
import { canManageDatasets } from "@/lib/roles";
import { cn } from "@/lib/utils";

function CreateForm({ orgId, orgName }: { orgId: string; orgName: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const form = useForm<DatasetFormValues>({ resolver: zodResolver(datasetFormSchema), defaultValues: blankForm() });
  // Re-renders only when dirty flips; watching every value re-rendered every field row per keystroke.
  const dirty = useWatch({
    control: form.control,
    compute: (v) => changes(v as DatasetFormValues, form.control._defaultValues as DatasetFormValues).dirty,
  });
  const { errors, isSubmitting } = form.formState;
  const invalidStatus = useInvalidSubmitStatus(errors);
  const editor = useAnnouncer();
  const addRef = useRef<HTMLButtonElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const listHref = `/orgs/${orgId}/datasets`;
  const guard = useUnsavedChangesGuard(dirty, {
    description: "This dataset hasn't been created yet.",
    onDiscard: () => form.reset(),
  });

  useEffect(() => {
    if (serverError) alertRef.current?.scrollIntoView({ block: "nearest" });
  }, [serverError]);

  const onSubmit = async (v: DatasetFormValues) => {
    setServerError(null);
    try {
      const ds = await api<Dataset>(apiPath`/orgs/${orgId}/datasets`, {
        method: "POST",
        body: JSON.stringify({ name: v.name, ...(v.description && { description: v.description }), fields: fieldsBody(v.fields) }),
      });
      queryClient.setQueryData(datasetKey(orgId, ds.id), ds);
      void queryClient.invalidateQueries({ queryKey: ["datasets", orgId] });
      // The new baseline: disarms the unsaved-changes guard before leaving.
      form.reset(form.getValues());
      // replace: Back returns to the list, not to the spent form.
      router.replace(`/orgs/${orgId}/datasets/${ds.id}`);
      toast.success("Dataset created");
    } catch (err) {
      const shown = showFormError(form, invalidStatus.announce, err, orgName);
      if (shown === "alert") setServerError(FIELDS_ALERT_COPY);
      else if (!shown) {
        setServerError(errorCopy(err));
        // The role changed: the refetch swaps the form for the "not allowed" state.
        if (isApiError(err, 403)) void queryClient.invalidateQueries({ queryKey: ["org", orgId] });
      }
    }
  };

  return (
    <form
      noValidate
      aria-labelledby="create-title"
      className="flex flex-col gap-6"
      onSubmit={(event) =>
        void form.handleSubmit(onSubmit, (e) => {
          invalidStatus.announce(firstErrorMessage(e) ?? "");
          // The empty-list error has no control of its own for react-hook-form to focus.
          if (!e.name && !e.description && form.getValues("fields").length === 0) addRef.current?.focus();
        })(event)
      }
    >
      {invalidStatus.status}
      {editor.region}
      <DetailsCard form={form} autoFocus />
      <FieldEditor form={form} lock="none" announce={editor.announce} addRef={addRef} />
      {serverError && (
        <Alert ref={alertRef} variant="destructive">
          <AlertDescription>{serverError}</AlertDescription>
        </Alert>
      )}
      <ActionBar>
        <Button type="button" variant="outline" className={barButton} onClick={() => (dirty ? guard.request(listHref) : router.push(listHref))}>
          Cancel
        </Button>
        <Button type="submit" className={barButton} disabled={isSubmitting} focusableWhenDisabled={isSubmitting}>
          {isSubmitting && <Spinner />}
          {isSubmitting ? "Creating..." : "Create dataset"}
        </Button>
      </ActionBar>
      {guard.dialog}
    </form>
  );
}

export default function NewDatasetPage({ params }: PageProps<"/orgs/[orgId]/datasets/new">) {
  const { orgId } = use(params);
  const queryClient = useQueryClient();
  const org = useOrg(orgId, { refetchOnMount: false });
  const member = !!org.data && !canManageDatasets(org.data.role);

  let body: React.ReactNode;
  if (org.isError && !org.data) {
    body = (
      <LoadError
        title="Couldn't load this page"
        retrying={org.isFetching}
        onRetry={() => void queryClient.invalidateQueries({ queryKey: ["org", orgId] })}
      />
    );
  } else if (!org.data) {
    body = <FormSkeleton rows={1} bar />;
  } else if (member) {
    body = (
      <div className="flex flex-col items-start gap-4">
        <p className="text-sm text-muted-foreground">Only owners and admins can create datasets.</p>
        <Link href={`/orgs/${orgId}/datasets`} className={cn(buttonVariants({ variant: "outline" }), "h-11 md:h-8")}>
          Back to datasets
        </Link>
      </div>
    );
  } else {
    body = <CreateForm orgId={orgId} orgName={org.data.name} />;
  }

  return (
    <div className="flex w-full max-w-5xl min-w-0 flex-col gap-6">
      {org.data && <title>{`Create dataset - ${org.data.name} - DataBridge`}</title>}
      <div className="flex flex-col gap-2">
        <DatasetsBreadcrumb orgId={orgId}>New dataset</DatasetsBreadcrumb>
        <h1 id="create-title" className={pageTitle}>
          Create dataset
        </h1>
        {!member && (
          <p className="text-sm text-muted-foreground">Name the dataset and define the fields every imported row must match.</p>
        )}
      </div>
      {body}
    </div>
  );
}
