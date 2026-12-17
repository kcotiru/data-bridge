"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import { Database } from "lucide-react";
import Link from "next/link";
import { useId, useRef, useState } from "react";
import { ActionBar, barButton } from "@/components/action-bar";
import { EmptyState } from "@/components/datasets/empty-state";
import type { Dataset, DatasetSummary } from "@/components/datasets/schema";
import { SchemaTable } from "@/components/datasets/schema-table";
import { FieldSkeleton } from "@/components/form-field";
import { LoadError } from "@/components/members/parts";
import { Button, buttonVariants } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { isApiError } from "@/lib/api";
import { countOf } from "@/lib/field-types";
import { canManageDatasets, type Role } from "@/lib/roles";
import { cn } from "@/lib/utils";

const NOT_FOUND = "That dataset wasn't found. Choose one from the list.";

/** Step 1 (brief section 1). With a draft, the dataset is fixed: its name as text. */
export function DatasetStep({ orgId, role, datasets, chosen, onChoose, draftDataset, dataset, announce, onNext }: {
  orgId: string;
  role: Role | undefined;
  datasets: UseQueryResult<DatasetSummary[]>;
  /** The chosen id (from `?datasetId=` or the select); may not be in the list. */
  chosen: string | null;
  onChoose: (id: string) => void;
  /** The draft's dataset name, once a draft exists. */
  draftDataset: string | null;
  dataset: UseQueryResult<Dataset>;
  announce: (message: string) => void;
  onNext: () => void;
}) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState(false);
  const list = datasets.data;
  const known = !!list && list.some((d) => d.id === chosen);
  const missing = (!!list && chosen !== null && !known) || isApiError(dataset.error, 404);

  const table =
    dataset.isError && !dataset.data ? (
      isApiError(dataset.error, 404) ? null : (
        <LoadError title="Couldn't load the dataset's fields" retrying={dataset.isFetching} onRetry={() => void dataset.refetch()} />
      )
    ) : (
      <div className="flex flex-col gap-3">
        {dataset.data && (
          <p className="text-sm">{countOf(dataset.data.fields.length, "field")}. Required fields must have a column in the file.</p>
        )}
        <SchemaTable dataset={dataset.data} />
      </div>
    );
  const bar = (
    <ActionBar>
      <Button
        className={barButton}
        onClick={() => {
          if (draftDataset !== null || (known && !missing)) return onNext();
          setError(true);
          triggerRef.current?.focus();
          announce("Choose a dataset.");
        }}
      >
        Next
      </Button>
    </ActionBar>
  );

  if (draftDataset !== null) {
    return (
      <>
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium wrap-anywhere">{draftDataset}</p>
          <p className="text-sm text-muted-foreground">To use a different dataset, discard this import.</p>
        </div>
        {table}
        {bar}
      </>
    );
  }
  if (datasets.isError && !list) {
    return <LoadError title="Couldn't load datasets" retrying={datasets.isFetching} onRetry={() => void datasets.refetch()} />;
  }
  if (!list) return <FieldSkeleton label="Dataset" className="h-11 w-full sm:w-80 md:h-8" />;
  if (list.length === 0) {
    const manager = role !== undefined && canManageDatasets(role);
    return (
      <EmptyState
        icon={<Database aria-hidden="true" />}
        title="No datasets yet"
        description={manager ? "Create a dataset first. Its fields decide what each imported row must contain." : "Ask an owner or admin to create one."}
      >
        {manager && (
          <Link href={`/orgs/${orgId}/datasets/new`} className={cn(buttonVariants(), "h-11 md:h-8")}>
            Create dataset
          </Link>
        )}
      </EmptyState>
    );
  }

  const items = list.map((d) => ({ value: d.id, label: d.name }));
  const showError = error && !(known && !missing);
  return (
    <>
      <div className="flex flex-col gap-2 sm:w-80">
        <Label htmlFor={`${id}-dataset`}>Dataset</Label>
        <Select
          items={items}
          value={known && !missing ? chosen : null}
          onValueChange={(v) => {
            if (!v) return;
            setError(false);
            onChoose(v);
          }}
        >
          <SelectTrigger
            id={`${id}-dataset`}
            ref={triggerRef}
            className="h-11 w-full md:h-8"
            aria-invalid={showError || undefined}
            aria-describedby={showError ? `${id}-error` : missing ? `${id}-missing` : undefined}
          >
            <SelectValue placeholder="Choose a dataset" />
          </SelectTrigger>
          <SelectContent>
            {items.map((d) => (
              <SelectItem key={d.value} value={d.value}>
                <span className="truncate">{d.label}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {showError ? (
          <FieldError id={`${id}-error`} role={undefined}>
            Choose a dataset.
          </FieldError>
        ) : (
          missing && (
            <p id={`${id}-missing`} className="text-sm text-muted-foreground">
              {NOT_FOUND}
            </p>
          )
        )}
      </div>
      {known && !missing && table}
      {bar}
    </>
  );
}
