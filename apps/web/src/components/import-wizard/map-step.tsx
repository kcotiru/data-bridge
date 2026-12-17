"use client";

import { useQuery } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Controller, useFormState, type UseFormReturn, useWatch } from "react-hook-form";
import { ActionBar, barButton } from "@/components/action-bar";
import type { Dataset, DatasetField } from "@/components/datasets/schema";
import type { RowError } from "@/components/imports/error-types";
import type { FieldMapping, Import, ImportConfig } from "@/components/imports/use-import";
import { TableFrame } from "@/components/members/parts";
import { Spinner } from "@/components/spinner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAfterRender } from "@/components/use-after-render";
import { api, apiPath } from "@/lib/api";
import { cellText, fieldTypes, formatCount } from "@/lib/field-types";
import { cn } from "@/lib/utils";
import { applyTemplate, type MappingValues, sameMappings } from "./logic";
import type { SampleRow } from "./preview-step";
import { SaveTemplateDialog } from "./save-template-dialog";
import { chainSummary } from "./transforms";
import { TransformsDialog } from "./transforms-dialog";

export type PreviewRow = { rowNumber: number; cells: string[]; values: Record<string, string | number | boolean | null>; errors: RowError[] };
export type PreviewData = { config: ImportConfig; rows: PreviewRow[] };
export type ActionError = { title?: string; message: string; details?: string[] };
type Template = { id: string; name: string; config: ImportConfig; createdAt: string };
type HeaderItem = { value: string | null; label: string };

const rowGrid = "@3xl/wizard:grid-cols-[minmax(0,14rem)_minmax(0,16rem)_minmax(0,1fr)]";

/** A step's action error, above the bar; scrolled into view so the sticky bar never hides it. */
export function StepAlert({ error }: { error: ActionError }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.scrollIntoView({ block: "nearest" }), [error]);
  return (
    <Alert ref={ref} variant="destructive">
      {error.title && <AlertTitle>{error.title}</AlertTitle>}
      <AlertDescription className="wrap-anywhere">
        {error.message && <p>{error.message}</p>}
        {error.details && (
          <ul className="list-disc pl-4">
            {error.details.map((d, i) => (
              <li key={i}>{d}</li>
            ))}
          </ul>
        )}
      </AlertDescription>
    </Alert>
  );
}

type RowProps = {
  form: UseFormReturn<MappingValues>;
  index: number;
  field: DatasetField;
  base: string;
  headerItems: HeaderItem[];
  /** Column to its first non-empty sample value. */
  examples: Map<string, string>;
  onEdit: (index: number) => void;
};

/**
 * One field's mapping. Memoized and subscribed to its own two values and one error only, so a change
 * re-renders this row and not the other 99 (Task 19's FieldRow lesson). Every prop is stable.
 */
const MappingRow = memo(function MappingRow({ form, index: i, field, base, headerItems, examples, onEdit }: RowProps) {
  const { control } = form;
  // `exact`: a plain "mappings.5" would also match mappings.50 to mappings.59.
  const names = useMemo(() => [`mappings.${i}.sourceColumn`, `mappings.${i}.transforms`] as const, [i]);
  const [sourceColumn, chain] = useWatch({ control, name: names, exact: true });
  const { errors } = useFormState({ control, name: `mappings.${i}.sourceColumn`, exact: true });
  const error = errors.mappings?.[i]?.sourceColumn?.message;
  const id = `${base}-${i}`;
  const example = sourceColumn !== null ? examples.get(sourceColumn) : undefined;
  const meta = [fieldTypes[field.type].label, field.required && "required", field.unique && "unique"].filter(Boolean).join(", ");

  return (
    <li>
      <div
        role="group"
        aria-labelledby={`${id}-label`}
        className={cn(
          "flex flex-col gap-3 rounded-lg border p-3 @3xl/wizard:grid @3xl/wizard:items-start @3xl/wizard:rounded-none @3xl/wizard:border-0 @3xl/wizard:px-3 @3xl/wizard:py-2",
          rowGrid,
        )}
      >
        <div className="min-w-0">
          <p id={`${id}-label`} className="truncate text-sm font-medium" title={field.label}>
            {field.label}
          </p>
          <p className="text-sm text-muted-foreground">{meta}</p>
        </div>
        <div className="grid gap-3 @md/wizard:grid-cols-2 @3xl/wizard:contents">
          <div className="flex min-w-0 flex-col gap-2">
            <Label htmlFor={`${id}-source`} className="@3xl/wizard:sr-only">
              Source column
            </Label>
            <Controller
              control={control}
              name={`mappings.${i}.sourceColumn`}
              render={({ field: f }) => (
                <Select items={headerItems} value={f.value} onValueChange={(v: string | null) => f.onChange(v)}>
                  <SelectTrigger
                    id={`${id}-source`}
                    ref={f.ref}
                    onBlur={f.onBlur}
                    className="h-11 w-full md:h-8"
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? `${id}-error` : undefined}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {headerItems.map((h) => (
                      <SelectItem key={h.value ?? ""} value={h.value} className={cn(h.value !== null && "font-mono")}>
                        {h.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            {error ? (
              <FieldError id={`${id}-error`} role={undefined}>
                {error}
              </FieldError>
            ) : (
              example && (
                <p className="truncate text-sm text-muted-foreground" title={example}>
                  Example: <span className="font-mono">{example}</span>
                </p>
              )
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <span aria-hidden="true" className="text-sm font-medium @3xl/wizard:hidden">
              Transforms
            </span>
            <div className="flex flex-col items-start gap-2 @3xl/wizard:flex-row @3xl/wizard:justify-between">
              <p id={`${id}-summary`} className="text-sm @3xl/wizard:pt-1.5">
                {chainSummary(chain)}
              </p>
              <Button
                id={`${id}-edit`}
                variant="outline"
                className="h-11 shrink-0 md:h-8"
                aria-label={`Edit transforms for ${field.label}`}
                aria-describedby={`${id}-summary`}
                onClick={() => onEdit(i)}
              >
                Edit
              </Button>
            </div>
          </div>
        </div>
      </div>
    </li>
  );
});

const PreviewTable = memo(function PreviewTable({ fields, rows }: { fields: DatasetField[]; rows: PreviewRow[] }) {
  return (
    <Table>
      <caption className="sr-only">First {formatCount(rows.length)} rows after mapping and transforms</caption>
      <TableHeader>
        <TableRow>
          <TableHead className="text-right">Row</TableHead>
          {fields.map((f) => (
            <TableHead key={f.key} className="whitespace-nowrap">
              {f.label}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => {
          const malformed = r.errors.find((e) => e.fieldKey === null);
          return (
            <TableRow key={r.rowNumber} className="*:py-3 md:*:py-2">
              <TableCell className="text-right align-top tabular-nums">{formatCount(r.rowNumber)}</TableCell>
              {malformed ? (
                <TableCell colSpan={fields.length} className="whitespace-normal text-destructive">
                  <ErrorText>Malformed row: {malformed.message}.</ErrorText>
                </TableCell>
              ) : (
                fields.map((f) => {
                  const err = r.errors.find((e) => e.fieldKey === f.key);
                  const text = cellText(f.type, r.values[f.key]);
                  return (
                    <TableCell key={f.key} className={cn("align-top", err ? "min-w-48 whitespace-normal text-destructive" : "whitespace-nowrap")}>
                      {err ? (
                        <ErrorText>{err.message}</ErrorText>
                      ) : text === null ? (
                        <span className="sr-only">Empty</span>
                      ) : (
                        <div className="max-w-48 truncate" title={text}>
                          {text}
                        </div>
                      )}
                    </TableCell>
                  );
                })
              )}
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
});

function ErrorText({ children }: { children: React.ReactNode }) {
  return (
    <span className="flex items-start gap-1">
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span>
        <span className="sr-only">Error: </span>
        {children}
      </span>
    </span>
  );
}

/** Step 4 (brief section 1): notices, template bar, mapping list, unused columns, preview panel, bar. */
export function MapStep({ orgId, draft, dataset, form, mappings, sample, preview, dirty, announce, validate, onBack, onNext }: {
  orgId: string;
  draft: Import;
  dataset: Dataset;
  form: UseFormReturn<MappingValues>;
  mappings: FieldMapping[];
  sample: SampleRow[] | null;
  preview: { data: PreviewData | null; pending: boolean; error: string | null; run: () => void };
  dirty: boolean;
  announce: (message: string) => void;
  validate: { busy: boolean; error: ActionError | null; run: () => void };
  onBack: () => void;
  onNext: () => void;
}) {
  const base = useId();
  const afterRender = useAfterRender();
  const saveRef = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [applied, setApplied] = useState<{ id: string; text: string } | null>(null);
  const { fields } = dataset;
  const { headers } = draft;

  const templates = useQuery({
    queryKey: ["templates", orgId, dataset.id],
    queryFn: () => api<Template[]>(apiPath`/orgs/${orgId}/datasets/${dataset.id}/templates`),
  });

  // Once when the step opens; then only on Preview rows (the API allows 30 a minute).
  const { run: runPreview } = preview;
  useEffect(() => runPreview(), [runPreview]);

  const headerItems = useMemo<HeaderItem[]>(() => [{ value: null, label: "Not mapped" }, ...headers.map((h) => ({ value: h, label: h }))], [headers]);
  const examples = useMemo(() => {
    const out = new Map<string, string>();
    headers.forEach((h, i) => {
      const v = sample?.find((r) => r.cells[i])?.cells[i];
      if (v) out.set(h, v);
    });
    return out;
  }, [headers, sample]);
  const onEdit = useCallback((i: number) => setEditing(i), []);

  const used = new Set(mappings.map((m) => m.sourceColumn));
  const unused = headers.filter((h) => !used.has(h));
  const stale = preview.data !== null && !sameMappings(preview.data.config.mappings, mappings);
  const problems = preview.data?.rows.filter((r) => r.errors.length > 0).length ?? 0;
  const validated = draft.status === "VALIDATED";

  const templateItems: HeaderItem[] = templates.isPending
    ? [{ value: null, label: "Loading templates..." }]
    : [{ value: null, label: "None" }, ...(templates.data ?? []).map((t) => ({ value: t.id, label: t.name }))];

  const apply = (id: string | null) => {
    const t = templates.data?.find((x) => x.id === id);
    if (!t) return setApplied(null);
    const result = applyTemplate(structuredClone(form.getValues("mappings")), t.config, fields, headers);
    form.setValue("mappings", result.mappings);
    const dropped = result.dropped.map((d) => `${d.label} (${d.column})`).join(", ");
    const text = `Applied ${t.name}.${dropped ? ` These columns from the template aren't in this file, so their fields are unmapped: ${dropped}.` : ""}`;
    setApplied({ id: t.id, text });
    announce(text);
  };

  const onValidate = form.handleSubmit(
    () => {
      setApplied(null);
      validate.run();
    },
    (errors) => {
      const first = errors.mappings?.findIndex?.((e) => e?.sourceColumn);
      const message = first !== undefined && first >= 0 ? errors.mappings?.[first]?.sourceColumn?.message : undefined;
      if (message) announce(message);
    },
  );

  return (
    <>
      {validated && (
        <Alert role={undefined}>
          <AlertTitle>These rows are already validated</AlertTitle>
          <AlertDescription>Changing the mapping means validating again, which replaces the current results.</AlertDescription>
        </Alert>
      )}
      {draft.status === "DRAFT" && draft.lastError && (
        <Alert variant="destructive" role={undefined}>
          <AlertTitle>The last validation didn&apos;t finish</AlertTitle>
          <AlertDescription>{draft.lastError}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex w-full flex-col gap-2 sm:w-64">
          <Label htmlFor={`${base}-template`}>Template</Label>
          <Select items={templateItems} value={applied?.id ?? null} onValueChange={(id: string | null) => apply(id)} disabled={!templates.data}>
            <SelectTrigger
              id={`${base}-template`}
              className="h-11 w-full md:h-8"
              aria-describedby={templates.isError ? `${base}-template-help` : undefined}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {templateItems.map((t) => (
                <SelectItem key={t.value ?? ""} value={t.value}>
                  <span className="truncate">{t.label}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button ref={saveRef} variant="outline" className="h-11 w-full sm:w-auto md:h-8" onClick={() => setSaveOpen(true)}>
          Save as template
        </Button>
        {templates.isError && (
          <p id={`${base}-template-help`} className="basis-full text-sm text-muted-foreground">
            Couldn&apos;t load templates.
          </p>
        )}
      </div>
      {applied && (
        <Alert role={undefined}>
          <AlertDescription className="wrap-anywhere">{applied.text}</AlertDescription>
        </Alert>
      )}
      <div className="@3xl/wizard:rounded-lg @3xl/wizard:border">
        <div
          aria-hidden="true"
          className={cn("hidden gap-3 border-b px-3 py-2 text-sm font-medium text-muted-foreground @3xl/wizard:grid", rowGrid)}
        >
          <span>Field</span>
          <span>Source column</span>
          <span>Transforms</span>
        </div>
        <ul aria-label="Field mappings" className="flex flex-col gap-3 @3xl/wizard:gap-0 @3xl/wizard:divide-y">
          {fields.map((f, i) => (
            <MappingRow key={f.key} form={form} index={i} field={f} base={base} headerItems={headerItems} examples={examples} onEdit={onEdit} />
          ))}
        </ul>
      </div>
      {unused.length > 0 && (
        <p className="text-sm text-muted-foreground wrap-anywhere">
          Columns not used:{" "}
          {unused.map((h, i) => (
            <span key={i}>
              {i > 0 && ", "}
              <span className="font-mono">{h}</span>
            </span>
          ))}
          .
        </p>
      )}

      <section aria-labelledby={`${base}-preview`} className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1 basis-64">
            <h3 id={`${base}-preview`} className="text-base font-semibold">
              Preview
            </h3>
            <p className="text-sm text-muted-foreground">
              Your mapping on the first 20 rows. Duplicates and values already in the dataset are checked during validation, not here.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {stale && <p className="text-sm text-muted-foreground">Your changes aren&apos;t in this preview yet.</p>}
            <Button
              variant="outline"
              className="h-11 md:h-8"
              disabled={preview.pending}
              focusableWhenDisabled={preview.pending}
              onClick={preview.run}
            >
              {preview.pending && <Spinner />}
              {preview.pending ? "Previewing..." : "Preview rows"}
            </Button>
          </div>
        </div>
        {preview.error && (
          <Alert variant="destructive">
            <AlertDescription className="wrap-anywhere">{preview.error}</AlertDescription>
          </Alert>
        )}
        {preview.data ? (
          <TableFrame busy={preview.pending} dim={preview.pending} scrollLabel="Mapping preview">
            <PreviewTable fields={fields} rows={preview.data.rows} />
          </TableFrame>
        ) : (
          preview.pending && <Skeleton aria-busy="true" className="h-40 w-full" />
        )}
        <p role="status" className="text-sm tabular-nums">
          {preview.data &&
            (problems > 0
              ? `${formatCount(problems)} of ${formatCount(preview.data.rows.length)} rows have problems.`
              : `No problems in these ${formatCount(preview.data.rows.length)} rows.`)}
        </p>
      </section>

      {validate.error && <StepAlert error={validate.error} />}
      <ActionBar>
        <Button variant="outline" className={barButton} onClick={onBack}>
          Back
        </Button>
        {validated && !dirty ? (
          <Button className={barButton} onClick={onNext}>
            Next
          </Button>
        ) : (
          <Button
            className={barButton}
            disabled={validate.busy}
            focusableWhenDisabled={validate.busy}
            onClick={(e) => void onValidate(e)}
          >
            {validate.busy && <Spinner />}
            {validate.busy ? "Starting..." : "Validate rows"}
          </Button>
        )}
      </ActionBar>

      {editing !== null && (
        <TransformsDialog
          field={fields[editing]}
          column={mappings[editing].sourceColumn}
          chain={mappings[editing].transforms}
          onApply={(chain) => form.setValue(`mappings.${editing}.transforms`, chain)}
          onClose={() => {
            const i = editing;
            setEditing(null);
            afterRender(() => document.getElementById(`${base}-${i}-edit`)?.focus());
          }}
        />
      )}
      <SaveTemplateDialog
        orgId={orgId}
        datasetId={dataset.id}
        datasetName={dataset.name}
        getConfig={() => ({ mappings: form.getValues("mappings") })}
        open={saveOpen}
        onOpenChange={setSaveOpen}
        finalFocus={saveRef}
      />
    </>
  );
}
