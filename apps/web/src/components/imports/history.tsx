"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useId, useRef } from "react";
import type { DatasetSummary } from "@/components/datasets/schema";
import { formatDateTime, SkeletonRows, TableFrame } from "@/components/members/parts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, apiPath } from "@/lib/api";
import { formatCount } from "@/lib/field-types";
import { ImportStatusBadge, importStatuses, type ImportStatus } from "./import-status-badge";
import { HISTORY_STATUSES, type HistoryFilters, type HistoryStatus, hasFilters, importHref } from "./logic";

/** `GET /imports` item (apps/api imports.service.ts importListSelect). */
export type ImportListItem = {
  id: string;
  datasetId: string;
  datasetName: string;
  fileName: string;
  status: ImportStatus;
  rowCount: number;
  successCount: number;
  failedCount: number;
  createdBy: { id: string; name: string };
  createdAt: string;
  finishedAt: string | null;
};

const control = "h-11 w-full md:h-8";
// The trigger sets its height under data-[size=default], which outranks a plain h-11.
const trigger = "w-full data-[size=default]:h-11 md:data-[size=default]:h-8";
const cell = "flex flex-col gap-2 sm:w-44";

/** A native date input, uncontrolled: Next applies a URL change in a transition, so a controlled date input
 *  would snap back mid-typing. A value changed elsewhere (Clear filters, a cleaned URL) is copied in, never
 *  under the cursor. */
function DateFilter({ label, value, min, max, onChange }: {
  label: string;
  value: string | null;
  min?: string;
  max?: string;
  onChange: (value: string | null) => void;
}) {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && el !== document.activeElement && el.value !== (value ?? "")) el.value = value ?? "";
  }, [value]);
  return (
    <div className={cell}>
      <Label htmlFor={id}>{label}</Label>
      <Input
        ref={ref}
        id={id}
        type="date"
        defaultValue={value ?? ""}
        min={min}
        max={max}
        className={control}
        onChange={(e) => onChange(e.target.value || null)}
      />
    </div>
  );
}

/** Brief section 2 filters. Every change goes through `onChange`, which resets the page. */
export function ImportFilters({ orgId, filters, onChange, onClear, statusRef }: {
  orgId: string;
  filters: HistoryFilters;
  onChange: (next: Partial<HistoryFilters>) => void;
  /** Clears every filter and focuses the Status trigger (`statusRef`). */
  onClear: () => void;
  statusRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const id = useId();
  const datasets = useQuery({
    queryKey: ["datasets", orgId],
    queryFn: () => api<DatasetSummary[]>(apiPath`/orgs/${orgId}/datasets`),
  });
  const datasetItems = [{ value: null as string | null, label: "All datasets" }, ...(datasets.data ?? []).map((d) => ({ value: d.id, label: d.name }))];

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-end">
        <div className={cell}>
          <Label id={`${id}-status-label`} htmlFor={`${id}-status`}>
            Status
          </Label>
          {/* My drafts lists DRAFT and VALIDATED only, so the status filter is off while it's on. On the trigger, not
              the root: the root syncs its store after render, so Clear filters couldn't focus the trigger yet. */}
          <Select multiple value={filters.status} onValueChange={(v: HistoryStatus[]) => onChange({ status: HISTORY_STATUSES.filter((s) => v.includes(s)) })}>
            {/* Named "Status, 2 statuses": the label, then the trigger's own text. */}
            <SelectTrigger ref={statusRef} disabled={filters.mine} id={`${id}-status`} aria-labelledby={`${id}-status-label ${id}-status`} className={trigger}>
              <SelectValue>
                {(v: HistoryStatus[]) => (filters.mine ? "Drafts" : v.length === 0 ? "All statuses" : v.length === 1 ? importStatuses[v[0]].label : `${v.length} statuses`)}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {HISTORY_STATUSES.map((s) => {
                const { label, icon: Icon } = importStatuses[s];
                return (
                  <SelectItem key={s} value={s}>
                    <Icon aria-hidden="true" />
                    {label}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        </div>
        <div className={cell}>
          <Label htmlFor={`${id}-dataset`}>Dataset</Label>
          <Select items={datasetItems} value={filters.datasetId} onValueChange={(datasetId: string | null) => onChange({ datasetId })} disabled={!datasets.data}>
            <SelectTrigger id={`${id}-dataset`} aria-describedby={datasets.isError ? `${id}-dataset-help` : undefined} className={trigger}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {datasetItems.map((d) => (
                <SelectItem key={d.value ?? "all"} value={d.value}>
                  {d.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {datasets.isError && (
            <p id={`${id}-dataset-help`} className="text-sm text-muted-foreground">
              Couldn&apos;t load datasets.
            </p>
          )}
        </div>
        <DateFilter label="From" value={filters.from} max={filters.to ?? undefined} onChange={(from) => onChange({ from })} />
        <DateFilter label="To" value={filters.to} min={filters.from ?? undefined} onChange={(to) => onChange({ to })} />
        {/* A 44 px tall label row below md, so the whole row is the touch target (the field editor's pattern). */}
        <label className="flex h-11 items-center gap-2 text-sm md:h-8">
          <Checkbox checked={filters.mine} onCheckedChange={(checked) => onChange({ mine: checked === true, status: [] })} />
          My drafts
        </label>
        {hasFilters(filters) && (
          <Button variant="ghost" className="col-span-2 h-11 md:h-8" onClick={onClear}>
            Clear filters
          </Button>
        )}
      </div>
    </div>
  );
}

const NotFinished = () => <span className="sr-only">Not finished</span>;

/** Brief section 2 table: one link per row (the file), so the frame needs no scroll label. */
export function ImportsTable({ orgId, caption, items, busy, dim }: {
  orgId: string;
  caption: string;
  items: ImportListItem[] | undefined;
  busy: boolean;
  dim: boolean;
}) {
  return (
    <TableFrame busy={busy} dim={dim}>
      <Table>
        <caption className="sr-only">{caption}</caption>
        <TableHeader>
          <TableRow>
            <TableHead>File</TableHead>
            <TableHead>Dataset</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Rows</TableHead>
            <TableHead className="text-right">Imported</TableHead>
            <TableHead className="text-right">Failed</TableHead>
            <TableHead>Created by</TableHead>
            <TableHead>Created</TableHead>
            <TableHead>Finished</TableHead>
          </TableRow>
        </TableHeader>
        {!items ? (
          <SkeletonRows rows={5} columns={9} />
        ) : (
          <TableBody>
            {items.map((i) => (
              <TableRow key={i.id} className="*:py-3 md:*:py-2">
                <TableCell>
                  <Link
                    href={importHref(orgId, i)}
                    title={i.fileName}
                    className="block max-w-64 min-w-32 truncate rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    {i.fileName}
                  </Link>
                </TableCell>
                <TableCell>
                  <div className="max-w-48 min-w-24 truncate" title={i.datasetName}>
                    {i.datasetName}
                  </div>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <ImportStatusBadge status={i.status} />
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatCount(i.rowCount)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCount(i.successCount)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCount(i.failedCount)}</TableCell>
                <TableCell>
                  <div className="max-w-48 min-w-24 truncate" title={i.createdBy.name}>
                    {i.createdBy.name}
                  </div>
                </TableCell>
                <TableCell className="whitespace-nowrap tabular-nums">{formatDateTime(i.createdAt)}</TableCell>
                <TableCell className="whitespace-nowrap tabular-nums">{i.finishedAt ? formatDateTime(i.finishedAt) : <NotFinished />}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        )}
      </Table>
    </TableFrame>
  );
}
