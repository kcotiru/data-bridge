"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { FileX } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { ActionBar, barButton } from "@/components/action-bar";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/datasets/empty-state";
import type { Dataset, DatasetSummary } from "@/components/datasets/schema";
import { useDataset } from "@/components/datasets/use-dataset";
import { ImportProgress } from "@/components/imports/import-progress";
import { type Import, type ImportConfig, importKey, useImport } from "@/components/imports/use-import";
import { LoadError } from "@/components/members/parts";
import { pageTitle } from "@/components/public-column";
import { Spinner } from "@/components/spinner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useUnsavedChangesGuard } from "@/components/unsaved-changes-guard";
import { useAfterRender } from "@/components/use-after-render";
import { useAnnouncer } from "@/components/use-announcer";
import { api, ApiError, apiPath, errorCopy, isApiError, NETWORK_COPY } from "@/lib/api";
import { type Me, useOrg } from "@/lib/auth";
import type { Role } from "@/lib/roles";
import { cn } from "@/lib/utils";
import { DatasetStep } from "./dataset-step";
import { mappingSchema, type MappingValues, sameMappings, startMapping, type Step, STEPS, stepFor } from "./logic";
import { type ActionError, MapStep, type PreviewData, type PreviewRow, StepAlert } from "./map-step";
import { PreviewStep, type SampleRow } from "./preview-step";
import { NO_VALID_ROWS, ReviewStep } from "./review-step";
import { Stepper } from "./stepper";
import { UploadResult, UploadStep } from "./upload-step";

type Go = (step: Step, then?: () => void) => void;

const descriptions: Record<Step, (datasetName: string) => string> = {
  1: () => "Choose the dataset these rows go into. Each row is checked against its fields.",
  2: () => "CSV, up to 20 MB and 100,000 rows. The first row must hold the column names.",
  3: () => "Check that the file was read correctly. These are the first rows exactly as they are in the file.",
  4: () => "Pick the column that fills each field, and how its values are cleaned up first.",
  5: (name) => `Every row is checked against the fields of ${name}, and unique values against the rest of the file and the records already there.`,
  6: () => "Rows with errors are skipped. The rest are imported in the background.",
};

function validateCopy(err: unknown): ActionError {
  if (isApiError(err, 400, "INVALID_CONFIG")) {
    const details = (err as ApiError).details;
    return { title: "The mapping has problems", message: "", details: Array.isArray(details) ? details.map(String) : undefined };
  }
  if (isApiError(err, 409, "INVALID_STATE")) return { message: "This import changed in another tab or window. It now shows its current step." };
  if (isApiError(err, 503, "QUEUE_UNAVAILABLE")) return { message: "Validation couldn't start. Try again." };
  if (err instanceof ApiError && err.status >= 400 && err.status < 500) return { message: errorCopy(err) };
  return { message: NETWORK_COPY };
}

function confirmCopy(err: unknown): ActionError {
  if (isApiError(err, 409, "NOTHING_TO_IMPORT")) return { message: NO_VALID_ROWS };
  if (isApiError(err, 409, "INVALID_STATE")) return { message: "This import was already started or discarded in another tab or window." };
  if (isApiError(err, 503, "QUEUE_UNAVAILABLE")) return { message: "The import couldn't start. Try again." };
  return { message: errorCopy(err) };
}

function previewCopy(err: unknown): string | null {
  if (isApiError(err, 429)) return "You've run many previews in a short time. Wait a minute and try again.";
  if (isApiError(err, 409, "INVALID_STATE") || isApiError(err, 404)) return null; // the draft refetch shows its current step
  if (isApiError(err, 422, "INVALID_FILE")) return `${(err as ApiError).message}.`;
  return errorCopy(err);
}

/**
 * Steps with a draft. Keyed by the draft and its dataset's field keys, so the mapping form starts from the
 * saved config, the suggestion or the defaults, and keeps its edits across Back and Next.
 * ponytail: a field added or removed while the draft is open restarts the mapping; the API's INVALID_CONFIG
 * covers a stale save. Merge by field key if people edit schemas mid-import.
 */
function DraftSteps({ orgId, role, draft, dataset, datasetQuery, datasets, upload, step, go, announce, staleSince, onReplace }: {
  orgId: string;
  role: Role | undefined;
  draft: Import;
  dataset: Dataset;
  datasetQuery: UseQueryResult<Dataset>;
  datasets: UseQueryResult<DatasetSummary[]>;
  upload: UploadResult | null;
  step: Step;
  go: Go;
  announce: (message: string) => void;
  staleSince: number | null;
  onReplace: () => void;
}) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const key = importKey(orgId, draft.id);
  const refetchDraft = () => void queryClient.invalidateQueries({ queryKey: key });
  const [baseline, setBaseline] = useState(() => startMapping(draft, dataset.fields));
  const form = useForm<MappingValues>({ resolver: zodResolver(mappingSchema(dataset.fields)), defaultValues: { mappings: baseline } });
  const mappings = useWatch({ control: form.control, name: "mappings" });
  // getValues returns the form's live object: a stored copy (preview config, saved baseline) must be cloned.
  const snapshot = useCallback(() => structuredClone(form.getValues("mappings")), [form]);
  const dirty = !sameMappings(mappings, baseline);
  const guard = useUnsavedChangesGuard(dirty, {
    description: `Your mapping for ${draft.fileName} hasn't been saved. It's saved when you validate.`,
    onDiscard: () => form.reset({ mappings: baseline }),
  });

  const [previewData, setPreviewData] = useState<PreviewData | null>(null);
  const preview = useMutation({
    mutationFn: async (config: ImportConfig) => {
      const res = await api<{ rows: PreviewRow[] }>(apiPath`/orgs/${orgId}/imports/${draft.id}/preview`, {
        method: "POST",
        body: JSON.stringify({ config }),
      });
      return { config, rows: res.rows };
    },
    onSuccess: setPreviewData,
    onError: (err) => (isApiError(err, 409, "INVALID_STATE") || isApiError(err, 404)) && refetchDraft(),
  });
  const { mutate: mutatePreview } = preview;
  const runPreview = useCallback(() => mutatePreview({ mappings: snapshot() }), [mutatePreview, snapshot]);

  // The upload's sample, or (on resume) the raw cells of the last preview.
  const sample = useMemo<SampleRow[] | null>(() => {
    if (upload?.id === draft.id) return upload.sampleRows.map((cells, i) => ({ rowNumber: i + 2, cells }));
    return previewData && previewData.rows.map(({ rowNumber, cells }) => ({ rowNumber, cells }));
  }, [upload, draft.id, previewData]);

  const validate = useMutation({
    mutationFn: async (save: boolean) => {
      const config = { mappings: snapshot() };
      if (save) {
        await api(apiPath`/orgs/${orgId}/imports/${draft.id}/config`, { method: "PUT", body: JSON.stringify({ config }) });
        setBaseline(config.mappings);
      }
      await api(apiPath`/orgs/${orgId}/imports/${draft.id}/validate`, { method: "POST" });
      return config;
    },
    onSuccess: (config) => {
      queryClient.setQueryData<Import>(key, (old) =>
        old && { ...old, config, status: "VALIDATING", processedRows: 0, validRows: 0, invalidRows: 0, lastError: null },
      );
      go(5);
    },
    onError: (err) => {
      if (isApiError(err, 400, "INVALID_CONFIG")) void queryClient.invalidateQueries({ queryKey: ["dataset", orgId, dataset.id] });
      if (isApiError(err, 409) || isApiError(err, 404) || isApiError(err, 503)) refetchDraft();
    },
  });

  const confirm = useMutation({
    mutationFn: () => api<{ id: string; status: Import["status"] }>(apiPath`/orgs/${orgId}/imports/${draft.id}/confirm`, { method: "POST" }),
    onSuccess: (res) => {
      toast.success("Import started");
      queryClient.setQueryData<Import>(key, (old) => old && { ...old, status: res.status, processedRows: 0 });
      for (const queryKey of [["imports", orgId], ["dashboard", orgId], ["dataset", orgId, draft.datasetId]]) {
        void queryClient.invalidateQueries({ queryKey });
      }
      // replace: Back returns to the page before the wizard, not to a spent draft.
      router.replace(`/orgs/${orgId}/imports/${draft.id}`);
    },
    onError: (err) => isApiError(err, 409, "INVALID_STATE") && refetchDraft(),
  });

  let content: React.ReactNode;
  if (step === 1) {
    content = (
      <DatasetStep
        orgId={orgId}
        role={role}
        datasets={datasets}
        chosen={draft.datasetId}
        onChoose={() => {}}
        draftDataset={draft.datasetName}
        dataset={datasetQuery}
        announce={announce}
        onNext={() => go(2)}
      />
    );
  } else if (step === 2) {
    content = (
      <UploadStep
        orgId={orgId}
        datasetId={draft.datasetId}
        draft={draft}
        describedBy=""
        announce={announce}
        onUploaded={() => {}}
        onMissingDataset={() => {}}
        onReplace={onReplace}
        onBack={() => go(1)}
        onNext={() => go(3)}
      />
    );
  } else if (step === 3) {
    content = <PreviewStep draft={draft} sample={sample} onBack={() => go(2)} onNext={() => go(4)} />;
  } else if (step === 4) {
    content = (
      <MapStep
        orgId={orgId}
        draft={draft}
        dataset={dataset}
        form={form}
        mappings={mappings}
        sample={sample}
        preview={{ data: previewData, pending: preview.isPending, error: preview.error ? previewCopy(preview.error) : null, run: runPreview }}
        dirty={dirty}
        announce={announce}
        validate={{ busy: validate.isPending, error: validate.error ? validateCopy(validate.error) : null, run: () => validate.mutate(true) }}
        onBack={() => go(3)}
        onNext={() => go(6)}
      />
    );
  } else if (step === 5) {
    content = (
      <>
        <ImportProgress imp={draft} mode="validate" announce={announce} staleSince={staleSince} />
        {validate.error && <StepAlert error={validateCopy(validate.error)} />}
        {draft.status !== "VALIDATING" && (
          <ActionBar>
            <Button variant="outline" className={barButton} onClick={() => go(4)}>
              Back
            </Button>
            {draft.status === "VALIDATED" ? (
              <Button className={barButton} onClick={() => go(6)}>
                Review results
              </Button>
            ) : (
              <Button
                className={barButton}
                disabled={validate.isPending}
                focusableWhenDisabled={validate.isPending}
                onClick={() => validate.mutate(false)}
              >
                {validate.isPending && <Spinner />}
                {validate.isPending ? "Starting..." : "Validate again"}
              </Button>
            )}
          </ActionBar>
        )}
      </>
    );
  } else {
    content = (
      <ReviewStep
        orgId={orgId}
        draft={draft}
        dataset={dataset}
        start={{ busy: confirm.isPending, error: confirm.error ? confirmCopy(confirm.error) : null, run: () => confirm.mutate() }}
        onBack={() => go(4)}
      />
    );
  }
  return (
    <>
      {content}
      {guard.dialog}
    </>
  );
}

const setParams = (next: Record<string, string | null>) => {
  const p = new URLSearchParams(window.location.search);
  for (const [k, v] of Object.entries(next)) {
    if (v === null) p.delete(k);
    else p.set(k, v);
  }
  // Native replaceState updates useSearchParams without a server round trip (the dataset page precedent).
  window.history.replaceState(null, "", `?${p}`);
};

/** `/orgs/[orgId]/imports/new` (brief section 1). The step comes from the draft in `?importId=`. */
export function ImportWizard({ orgId }: { orgId: string }) {
  const router = useRouter();
  const search = useSearchParams();
  const queryClient = useQueryClient();
  const headingId = useId();
  const org = useOrg(orgId, { refetchOnMount: false });
  // The draft id and the user's last step choice live here and are mirrored to the URL. Next applies a native
  // replaceState in a transition, so reading the id back from the URL would lag a step behind. A URL change
  // this component didn't write (a link to the same route) is adopted, with a fresh step.
  const urlId = search.get("importId");
  const [nav, setNav] = useState<{ id: string | null; url: string | null; step: Step | null }>({ id: urlId, url: urlId, step: null });
  if (urlId !== nav.url) setNav({ id: urlId, url: urlId, step: urlId === nav.id ? nav.step : null });
  const importId = nav.id;
  const draftQuery = useImport(orgId, importId);
  const draft = importId ? draftQuery.data : undefined;
  const [upload, setUpload] = useState<UploadResult | null>(null);
  const [chosen, setChosen] = useState<string | null>(() => search.get("datasetId"));
  const datasets = useQuery({
    queryKey: ["datasets", orgId],
    queryFn: () => api<DatasetSummary[]>(apiPath`/orgs/${orgId}/datasets`),
    enabled: importId === null,
  });
  // Trusted until the list says otherwise (deleted, or beyond the first 200).
  const listed = datasets.data && !datasets.data.some((d) => d.id === chosen) ? null : chosen;
  const datasetQuery = useDataset(orgId, draft?.datasetId ?? listed);
  const { announce, region } = useAnnouncer();
  const afterRender = useAfterRender();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  const discardedRef = useRef(false);
  const [discard, setDiscard] = useState<{ open: boolean; kind: "header" | "replace" }>({ open: false, kind: "header" });

  let step = stepFor(draft?.status, nav.step);
  if (!draft && step === 2 && listed === null) step = 1;

  useEffect(() => {
    if (step === "detail" && draft) router.replace(`/orgs/${orgId}/imports/${encodeURIComponent(draft.id)}`);
  }, [step, draft, router, orgId]);

  /** A step change the user caused: focus the new step's heading and bring the column's top into view. */
  const go = useCallback<Go>(
    (next, then) => {
      setNav((n) => ({ ...n, step: next }));
      afterRender(() => {
        columnRef.current?.scrollIntoView({ block: "start" });
        headingRef.current?.focus({ preventScroll: true });
        then?.();
      });
    },
    [afterRender],
  );

  const discardM = useMutation({
    mutationFn: (id: string) => api<void>(apiPath`/orgs/${orgId}/imports/${id}`, { method: "DELETE" }),
    onSuccess: (_, id) => discarded(id),
    onError: (err, id) => isApiError(err, 404) && discarded(id),
  });
  const discarded = (id: string) => {
    const dsId = draft?.datasetId ?? null;
    discardedRef.current = true;
    setDiscard((d) => ({ ...d, open: false }));
    setUpload(null);
    setChosen(dsId);
    setNav((n) => ({ ...n, id: null }));
    setParams({ importId: null, datasetId: dsId });
    toast.success("Import discarded");
    void queryClient.invalidateQueries({ queryKey: ["dataset", orgId, dsId] });
    // Removed once nothing observes it: removing an observed query would refetch a 404.
    go(discard.kind === "replace" ? 2 : 1, () => queryClient.removeQueries({ queryKey: importKey(orgId, id) }));
  };
  const discardStarted = isApiError(discardM.error, 409);

  const onUploaded = (res: UploadResult) => {
    const name = datasetQuery.data?.name ?? datasets.data?.find((d) => d.id === listed)?.name ?? "";
    setUpload(res);
    // The draft as GET would return it, so step 3 renders without a loading flash.
    queryClient.setQueryData<Import>(importKey(orgId, res.id), {
      id: res.id,
      datasetId: listed!,
      datasetName: name,
      createdBy: { name: queryClient.getQueryData<Me>(["me"])?.user.name ?? "" },
      fileName: res.fileName,
      fileSize: res.fileSize,
      headers: res.headers,
      rowCount: res.rowCount,
      config: null,
      suggestedConfig: res.suggestedConfig,
      status: "DRAFT",
      validRows: 0,
      invalidRows: 0,
      processedRows: 0,
      successCount: 0,
      failedCount: 0,
      checkpointRow: 0,
      cancelRequestedAt: null,
      lastError: null,
      createdAt: new Date().toISOString(),
      validatedAt: null,
      queuedAt: null,
      startedAt: null,
      finishedAt: null,
    });
    setNav((n) => ({ ...n, id: res.id }));
    setParams({ importId: res.id, datasetId: null });
    go(3);
  };

  const header = (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-2">
        <h1 className={pageTitle}>New import</h1>
        {draft ? (
          <p className="truncate text-sm text-muted-foreground" title={`${draft.fileName} into ${draft.datasetName}`}>
            {draft.fileName} into {draft.datasetName}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">Bring rows from a CSV file into a dataset.</p>
        )}
      </div>
      {draft && step !== "detail" && (
        <Button
          variant="outline"
          className="h-11 w-full sm:w-auto md:h-8"
          onClick={() => {
            discardM.reset();
            discardedRef.current = false;
            setDiscard({ open: true, kind: "header" });
          }}
        >
          Discard import
        </Button>
      )}
    </div>
  );

  let body: React.ReactNode;
  const gone = isApiError(draftQuery.error, 404) || (!!draft && isApiError(datasetQuery.error, 404));
  if (importId && gone) {
    body = (
      <EmptyState icon={<FileX aria-hidden="true" />} title="This import no longer exists" description="It was discarded, or its dataset was deleted.">
        <Link href={`/orgs/${orgId}/imports/new`} className={cn(buttonVariants(), "h-11 md:h-8")}>
          Start a new import
        </Link>
      </EmptyState>
    );
  } else if (importId && draftQuery.isError && !draft) {
    body = <LoadError title="Couldn't load this import" retrying={draftQuery.isFetching} onRetry={() => void draftQuery.refetch()} />;
  } else {
    const loading = step === "detail" || (importId !== null && !draft) || (!!draft && !datasetQuery.data);
    const n = typeof step === "number" && !loading ? step : null;
    let content: React.ReactNode;
    if (draft && datasetQuery.isError && !datasetQuery.data) {
      content = (
        <LoadError title="Couldn't load the dataset's fields" retrying={datasetQuery.isFetching} onRetry={() => void datasetQuery.refetch()} />
      );
    } else if (loading || n === null) {
      content = (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-8 w-full sm:w-80" />
          <Skeleton className="h-64 w-full" />
        </div>
      );
    } else if (draft) {
      content = (
        <DraftSteps
          key={`${draft.id}:${datasetQuery.data!.fields.map((f) => f.key).join(",")}`}
          orgId={orgId}
          role={org.data?.role}
          draft={draft}
          dataset={datasetQuery.data!}
          datasetQuery={datasetQuery}
          datasets={datasets}
          upload={upload}
          step={n}
          go={go}
          announce={announce}
          staleSince={draftQuery.isError ? draftQuery.dataUpdatedAt : null}
          onReplace={() => {
            discardM.reset();
            discardedRef.current = false;
            setDiscard({ open: true, kind: "replace" });
          }}
        />
      );
    } else if (n === 1) {
      content = (
        <DatasetStep
          orgId={orgId}
          role={org.data?.role}
          datasets={datasets}
          chosen={chosen}
          onChoose={(id) => {
            setChosen(id);
            setParams({ datasetId: id });
          }}
          draftDataset={null}
          dataset={datasetQuery}
          announce={announce}
          onNext={() => go(2)}
        />
      );
    } else {
      content = (
        <UploadStep
          orgId={orgId}
          datasetId={listed!}
          draft={null}
          describedBy={`${headingId}-desc`}
          announce={announce}
          onUploaded={onUploaded}
          onMissingDataset={() => void queryClient.invalidateQueries({ queryKey: ["datasets", orgId] })}
          onReplace={() => {}}
          onBack={() => go(1)}
          onNext={() => {}}
        />
      );
    }
    body = (
      <>
        <Stepper current={n} />
        <section aria-labelledby={headingId} aria-busy={loading || undefined} className="flex flex-col gap-6">
          <div className="flex flex-col gap-1">
            {n !== null && <p className="text-sm text-muted-foreground tabular-nums @4xl/wizard:hidden">Step {n} of 6</p>}
            <h2 id={headingId} ref={headingRef} tabIndex={-1} className="text-lg font-semibold outline-none">
              {n !== null ? STEPS[n - 1] : "Loading import"}
            </h2>
            {n !== null && (
              <p id={`${headingId}-desc`} className="text-sm text-muted-foreground wrap-anywhere">
                {descriptions[n](draft?.datasetName ?? "")}
              </p>
            )}
          </div>
          {content}
        </section>
      </>
    );
  }

  return (
    <div ref={columnRef} className="@container/wizard mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-6">
      {org.data && <title>{`New import - ${org.data.name} - DataBridge`}</title>}
      {region}
      {header}
      {body}
      {draft && (
        <ConfirmDialog
          open={discard.open}
          onOpenChange={(open) => {
            if (open) return;
            setDiscard((d) => ({ ...d, open: false }));
            if (discardStarted) router.replace(`/orgs/${orgId}/imports/${encodeURIComponent(draft.id)}`);
          }}
          title={discard.kind === "replace" ? "Upload a different file?" : "Discard this import?"}
          description={`This deletes ${draft.fileName} and its mapping. Nothing has been imported from it.`}
          cancelLabel="Keep import"
          confirmLabel="Discard import"
          busyLabel="Discarding..."
          busy={discardM.isPending}
          error={discardStarted ? "This import has already started, so it can't be discarded." : discardM.error ? errorCopy(discardM.error) : null}
          confirmDisabled={discardStarted}
          onConfirm={() => discardM.mutate(draft.id)}
          finalFocus={() => (discardedRef.current ? headingRef.current : true)}
        />
      )}
    </div>
  );
}
