"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Lock as LockIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useInvalidSubmitStatus } from "@/components/form-field";
import { ImportStatusBadge } from "@/components/imports/import-status-badge";
import { formatDateTime } from "@/components/members/parts";
import { textLink } from "@/components/public-column";
import { Spinner } from "@/components/spinner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardFooter, CardHeader } from "@/components/ui/card";
import { api, apiPath, ApiError, errorCopy, isApiError } from "@/lib/api";
import { countOf } from "@/lib/field-types";
import { cn } from "@/lib/utils";
import { ActionBar, barButton } from "@/components/action-bar";
import { useUnsavedChangesGuard } from "@/components/unsaved-changes-guard";
import { useAfterRender } from "@/components/use-after-render";
import { useAnnouncer } from "@/components/use-announcer";
import { CardHeading, DetailsCard, FIELDS_ALERT_COPY, FormSkeleton, showFormError } from "./dataset-form";
import { FieldEditor } from "./field-editor";
import { SchemaTable } from "./schema-table";
import { importHref } from "@/components/imports/logic";
import {
  changes,
  type Dataset,
  datasetFormSchema,
  type DatasetFormValues,
  detailsBody,
  fieldsBody,
  firstErrorMessage,
  lockOf,
  draftConflict,
  refreshDraft,
  schemaLockCopy,
  STALE_COPY,
  staleError,
  toFormValues,
} from "./schema";
import { datasetKey } from "./use-dataset";

const UNKNOWN_FIELD_COPY = "Someone else changed these fields while you were editing. Discard your field changes to load the latest version.";

/** Not a live region: it's there on load, and a refetch updates it silently (role={undefined}, the FieldError precedent). */
function LockBanner({ orgId, locked, manager = true }: { orgId: string; locked: Dataset["locked"]; manager?: boolean }) {
  const lock = lockOf(locked);
  if (lock === "none") return null;
  const imports = locked.activeImports;
  return (
    <Alert role={undefined}>
      <LockIcon aria-hidden="true" />
      {lock === "import" ? (
        <>
          {manager ? (
            <>
              <AlertTitle>Only field labels and field order can change right now</AlertTitle>
              <AlertDescription>
                These imports were checked against the current fields, so fields can&apos;t be added, removed or changed until
                they&apos;re done. To unlock, finish or discard each draft, let queued and running imports end, and cancel or
                successfully retry a failed one.
              </AlertDescription>
            </>
          ) : (
            <>
              <AlertTitle>Imports are using these fields</AlertTitle>
              <AlertDescription>
                Admins can&apos;t change this dataset&apos;s fields until these imports are done. Finish or discard your drafts
                below when you&apos;re ready.
              </AlertDescription>
            </>
          )}
          {imports.length > 0 && (
            <ul className="col-start-2 mt-2 flex min-w-0 flex-col gap-2 md:gap-1">
              {imports.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Link
                    href={importHref(orgId, i)}
                    title={i.fileName}
                    className={cn(textLink, "inline-block max-w-full truncate py-3 align-bottom sm:max-w-64 md:py-0")}
                  >
                    {i.fileName}
                  </Link>
                  <ImportStatusBadge status={i.status} />
                  <span className="text-sm whitespace-nowrap text-muted-foreground tabular-nums">{formatDateTime(i.createdAt)}</span>
                </li>
              ))}
              {imports.length === 5 && (
                <li className="text-sm text-muted-foreground">Showing the 5 newest. More imports may hold the lock.</li>
              )}
            </ul>
          )}
        </>
      ) : (
        <>
          <AlertTitle>This dataset has records, so its fields are fixed</AlertTitle>
          <AlertDescription>
            You can rename fields, reorder them and add fields that are optional and not unique. Keys, types, the required
            and unique settings, and removing a field are locked so every stored record stays valid.
          </AlertDescription>
        </>
      )}
    </Alert>
  );
}

/** `reload`: a 409 STALE_DATASET; Reload refetches and the refetch effect below merges the draft (refreshDraft). */
type SaveError = { message: string; discard?: "fields" | "refetch"; reload?: true };

function SchemaForm({ orgId, orgName, dataset }: { orgId: string; orgName: string; dataset: Dataset }) {
  const queryClient = useQueryClient();
  const form = useForm<DatasetFormValues>({ resolver: zodResolver(datasetFormSchema), defaultValues: toFormValues(dataset) });
  // The baseline is the form's defaultValues: reset() moves it on load, save and discard. Read live,
  // since this component no longer re-renders on every keystroke.
  // ponytail: _defaultValues is an internal Control member, safe while react-hook-form is pinned at 7.93.0.
  // Upgrade path: formState.isDirty, with shouldDirty: true on every setValue below.
  const baseline = () => form.control._defaultValues as DatasetFormValues;
  // Re-renders only when dirty flips; watching every value re-rendered all 100 field rows per keystroke.
  const dirty = useWatch({ control: form.control, compute: (v) => changes(v as DatasetFormValues, baseline()).dirty });
  const { errors, isSubmitting } = form.formState;
  const invalidStatus = useInvalidSubmitStatus(errors);
  const editor = useAnnouncer();
  const afterRender = useAfterRender();
  const addRef = useRef<HTMLButtonElement>(null);
  const discardRef = useRef<HTMLButtonElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const [saveError, setSaveError] = useState<SaveError | null>(null);
  /** The dataset a Reload fetched: the user asked for it, so merging it isn't news. */
  const reloaded = useRef<Dataset | null>(null);
  const lock = lockOf(dataset.locked);

  // A background refetch moves the baseline. A clean draft follows it; a dirty one keeps only the
  // parts the user edited, so a later save can't send back a stale field list or name.
  useEffect(() => {
    const saved = form.control._defaultValues as DatasetFormValues;
    const next = toFormValues(dataset);
    if (!changes(next, saved).dirty) return;
    const current = form.getValues();
    if (!changes(current, saved).dirty) return form.reset(next);
    const merged = refreshDraft(current, saved, next);
    // Someone else changed a part the user also edited: keep the draft, but say so (Reload or save over it).
    if (reloaded.current !== dataset && draftConflict(current, saved, next)) setSaveError({ message: STALE_COPY, reload: true });
    // Only the parts that change: re-setting an edited field list would remount its rows mid-typing.
    // Before the reset: reset() forgets the field array's name until it re-renders, so a later
    // setValue("fields") wouldn't reach useFieldArray.
    if (merged.name !== current.name) form.setValue("name", merged.name);
    if (merged.description !== current.description) form.setValue("description", merged.description);
    if (merged.fields !== current.fields) form.setValue("fields", merged.fields);
    form.reset(next, { keepValues: true, keepErrors: true, keepIsSubmitted: true });
  }, [dataset, form]);

  // Again when the 409's refetch adds the banner above and pushes the Alert under the sticky bar.
  useEffect(() => {
    if (saveError) alertRef.current?.scrollIntoView({ block: "nearest" });
  }, [saveError, dataset.locked]);

  const guard = useUnsavedChangesGuard(dirty, {
    description: `Your changes to ${dataset.name} haven't been saved.`,
    onDiscard: () => {
      form.reset(toFormValues(dataset));
      setSaveError(null);
    },
    // Only for the Discard button's own request; a link that opened it gets focus back by default.
    discardFocus: discardRef,
  });

  /** Makes a saved dataset the baseline. `keepDetails`: the PATCH failed, so the name and description drafts stay. */
  const commit = (ds: Dataset, keepDetails = false) => {
    queryClient.setQueryData(datasetKey(orgId, ds.id), ds);
    void queryClient.invalidateQueries({ queryKey: ["datasets", orgId] });
    const { name, description } = form.getValues();
    form.reset(toFormValues(ds));
    if (keepDetails) {
      form.setValue("name", name);
      form.setValue("description", description);
    }
  };

  const refetch = () =>
    queryClient.fetchQuery({
      queryKey: datasetKey(orgId, dataset.id),
      queryFn: () => api<Dataset>(apiPath`/orgs/${orgId}/datasets/${dataset.id}`),
      staleTime: 0,
    });

  const discardFields = async (fetch: boolean) => {
    let ds = dataset;
    if (fetch) {
      try {
        ds = await refetch();
      } catch (err) {
        setSaveError({ message: errorCopy(err), discard: "refetch" });
        return;
      }
    }
    const { name, description } = form.getValues();
    form.reset({ ...baseline(), fields: toFormValues(ds).fields });
    form.setValue("name", name);
    form.setValue("description", description);
    setSaveError(null);
    afterRender(() => form.setFocus("fields.0.label"));
    editor.announce("Field changes discarded.");
  };

  // The new dataset reaches the refetch effect, which keeps the edited parts (refreshDraft) and moves the
  // baseline, so the next save sends the new version.
  const reload = async () => {
    try {
      reloaded.current = await refetch();
    } catch (err) {
      setSaveError({ message: errorCopy(err), reload: true });
      return;
    }
    setSaveError(null);
    afterRender(() => form.setFocus("name"));
    editor.announce("Latest version loaded. Your unsaved changes are kept.");
  };

  const onCommonError = (err: unknown, prefix: string) => {
    if (isApiError(err, 404)) {
      // Deleted meanwhile: the refetch 404s and the page renders not-found.
      void queryClient.invalidateQueries({ queryKey: ["datasets", orgId] });
      void queryClient.invalidateQueries({ queryKey: datasetKey(orgId, dataset.id) });
      return;
    }
    if (isApiError(err, 403)) void queryClient.invalidateQueries({ queryKey: ["org", orgId] });
    setSaveError({ message: prefix + errorCopy(err) });
  };

  const onSubmit = async (v: DatasetFormValues) => {
    setSaveError(null);
    const raw = form.getValues();
    const base = baseline();
    const todo = changes(raw, base);
    // A refetch that matched the draft leaves the dirty flag stale (a keepValues reset doesn't recompute it).
    if (!todo.dirty) return form.reset(raw);
    let saved: Dataset | null = null;
    // Fields first: their lock is the likelier failure, so the common failure leaves nothing saved.
    if (todo.fields) {
      try {
        saved = await api<Dataset>(apiPath`/orgs/${orgId}/datasets/${dataset.id}/fields`, {
          method: "PUT",
          // The rendered dataset is the baseline's (the refetch effect keeps them in step).
          body: JSON.stringify({ fields: fieldsBody(v.fields), version: dataset.version }),
        });
      } catch (err) {
        const stale = staleError(err);
        if (stale) setSaveError(stale);
        else if (isApiError(err, 409, "SCHEMA_LOCKED")) {
          void queryClient.invalidateQueries({ queryKey: datasetKey(orgId, dataset.id) });
          setSaveError({ message: schemaLockCopy((err as ApiError).details), discard: "fields" });
        } else if (isApiError(err, 400, "VALIDATION_FAILED") && ((err as ApiError).details as { reason?: string } | undefined)?.reason === "UNKNOWN_FIELD_ID") {
          setSaveError({ message: UNKNOWN_FIELD_COPY, discard: "refetch" });
        } else {
          // Any other 400 (no zod issue array) has no field to show on: the Alert.
          const shown = showFormError(form, invalidStatus.announce, err, orgName);
          if (shown === "alert") setSaveError({ message: FIELDS_ALERT_COPY });
          else if (!shown) onCommonError(err, "");
        }
        return;
      }
    }
    if (todo.details) {
      // After a fields PUT, the version it returned.
      const body = detailsBody(raw, v, base, (saved ?? dataset).version);
      try {
        saved = await api<Dataset>(apiPath`/orgs/${orgId}/datasets/${dataset.id}`, { method: "PATCH", body: JSON.stringify(body) });
      } catch (err) {
        const partial = saved !== null;
        if (saved) commit(saved, true);
        const prefix = partial ? "The fields were saved. " : "";
        const stale = staleError(err, prefix);
        const shown = stale ? null : showFormError(form, invalidStatus.announce, err, orgName);
        if (stale) setSaveError(stale);
        else if (shown === "alert") setSaveError({ message: prefix + FIELDS_ALERT_COPY });
        else if (!shown) onCommonError(err, prefix);
        else if (partial && isApiError(err, 409, "NAME_TAKEN")) {
          setSaveError({ message: "The fields were saved. The name wasn't: another dataset already uses it." });
        }
        return;
      }
    }
    if (saved) commit(saved);
    toast.success("Dataset saved");
  };

  return (
    <form
      noValidate
      aria-label="Schema"
      className="flex max-w-5xl flex-col gap-6"
      onSubmit={form.handleSubmit(onSubmit, (e) => invalidStatus.announce(firstErrorMessage(e) ?? ""))}
    >
      {invalidStatus.status}
      {editor.region}
      <LockBanner orgId={orgId} locked={dataset.locked} />
      <DetailsCard form={form} />
      <FieldEditor form={form} lock={lock} announce={editor.announce} addRef={addRef} />
      {saveError && (
        <Alert ref={alertRef} variant="destructive">
          <AlertDescription>{saveError.message}</AlertDescription>
          {saveError.discard && (
            <div className="mt-2">
              <Button type="button" variant="outline" className="h-11 md:h-8" onClick={() => void discardFields(saveError.discard === "refetch")}>
                Discard field changes
              </Button>
            </div>
          )}
          {saveError.reload && (
            <div className="mt-2">
              <Button type="button" variant="outline" className="h-11 md:h-8" onClick={() => void reload()}>
                Reload
              </Button>
            </div>
          )}
        </Alert>
      )}
      <ActionBar status={dirty ? "Unsaved changes" : null}>
        <Button
          ref={discardRef}
          type="button"
          variant="outline"
          className={barButton}
          disabled={!dirty || isSubmitting}
          // Stays focusable when the discard confirm leaves it disabled, so focus doesn't drop to <body>.
          focusableWhenDisabled
          onClick={() => guard.request()}
        >
          Discard changes
        </Button>
        <Button type="submit" className={barButton} disabled={!dirty || isSubmitting} focusableWhenDisabled>
          {isSubmitting && <Spinner />}
          {isSubmitting ? "Saving..." : "Save changes"}
        </Button>
      </ActionBar>
      {guard.dialog}
    </form>
  );
}

function DeleteCard({ orgId, dataset }: { orgId: string; dataset: Dataset }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // Drop the deleted dataset's cache once this page unmounts; removing it while observed would refetch a 404.
  const deleted = useRef(false);
  useEffect(
    () => () => {
      if (deleted.current) queryClient.removeQueries({ queryKey: datasetKey(orgId, dataset.id) });
    },
    [queryClient, orgId, dataset.id],
  );
  const listHref = `/orgs/${orgId}/datasets`;

  const remove = useMutation({
    mutationFn: () => api<void>(apiPath`/orgs/${orgId}/datasets/${dataset.id}`, { method: "DELETE" }),
    onSuccess: () => {
      deleted.current = true;
      toast.success(`${dataset.name} deleted`);
      void queryClient.invalidateQueries({ queryKey: ["datasets", orgId] });
      router.replace(listHref);
    },
    onError: (err) => {
      // So the banner's import list is current when the dialog closes.
      if (isApiError(err, 409, "DATASET_BUSY")) void queryClient.invalidateQueries({ queryKey: datasetKey(orgId, dataset.id) });
      if (isApiError(err, 403)) void queryClient.invalidateQueries({ queryKey: ["org", orgId] });
    },
  });

  const records = dataset.recordCount;
  const err = remove.error;
  const gone = isApiError(err, 404);
  let error: string | null = null;
  if (isApiError(err, 409, "DATASET_BUSY")) {
    error =
      "An import into this dataset is being validated, queued or running. The imports holding the dataset are listed at the top of the Schema tab. Wait for them to finish or cancel them, then try again.";
  } else if (gone) error = "This dataset was already deleted.";
  else if (err) error = errorCopy(err);

  return (
    <Card role="region" aria-labelledby="delete-title" className="max-w-5xl">
      <CardHeader>
        <CardHeading id="delete-title">Delete dataset</CardHeading>
        <CardDescription className="wrap-anywhere">
          {records > 0
            ? `Deletes ${dataset.name} with its ${countOf(records, "record")}, mapping templates and import history. This can't be undone.`
            : `Deletes ${dataset.name} with its mapping templates and import history. This can't be undone.`}
        </CardDescription>
      </CardHeader>
      <CardFooter className="justify-end">
        <Button
          variant="outline"
          className="h-11 w-full md:h-8 md:w-auto"
          onClick={() => {
            remove.reset();
            setOpen(true);
          }}
        >
          Delete dataset
        </Button>
      </CardFooter>
      <ConfirmDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next && gone) router.replace(listHref);
        }}
        title={`Delete ${dataset.name}?`}
        description={`This permanently deletes ${records > 0 ? `${countOf(records, "record")}, ` : ""}every field, the mapping templates and all imports into this dataset, including their error reports and uploaded files. This can't be undone.`}
        confirmLabel="Delete dataset"
        busyLabel="Deleting..."
        busy={remove.isPending}
        error={error}
        confirmDisabled={isApiError(err, 409) || isApiError(err, 403) || gone}
        onConfirm={() => remove.mutate()}
      />
    </Card>
  );
}

export function SchemaTab({ orgId, orgName, manager, dataset }: {
  orgId: string;
  orgName: string;
  manager: boolean;
  dataset: Dataset | undefined;
}) {
  if (!manager) {
    // A Member's list holds their own drafts (plus confirmed imports), so they can get back to one.
    return (
      <div className="flex flex-col gap-6">
        {dataset && dataset.locked.activeImports.length > 0 && <LockBanner orgId={orgId} locked={dataset.locked} manager={false} />}
        <SchemaTable dataset={dataset} />
      </div>
    );
  }
  if (!dataset) return <FormSkeleton rows={3} bar={false} />;
  return (
    <div className="flex flex-col gap-6">
      <SchemaForm orgId={orgId} orgName={orgName} dataset={dataset} />
      <DeleteCard orgId={orgId} dataset={dataset} />
    </div>
  );
}
