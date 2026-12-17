"use client";

import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { BookmarkPlus, MoreHorizontal, Rows3, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { formatDate, formatDateTime, LoadError, SkeletonRows, TableFrame } from "@/components/members/parts";
import { TablePagination } from "@/components/table-pagination";
import { Button, buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, apiPath, errorCopy, isApiError } from "@/lib/api";
import { cellText, formatCount } from "@/lib/field-types";
import { clampPage, pageCount } from "@/lib/pagination";
import { cn } from "@/lib/utils";
import { EmptyState } from "./empty-state";
import type { Dataset, DatasetField } from "./schema";

const PAGE_SIZE = 50;
// The API stops at 10,000 records (offset paging); the UI says so instead of offering a page that 400s.
const MAX_PAGES = 10_000 / PAGE_SIZE;

type RecordsPage = {
  items: { id: string; rowNumber: number; importId: string; data: Record<string, unknown>; createdAt: string }[];
  total: number;
  page: number;
  pageSize: number;
};

function RecordCell({ field, value }: { field: DatasetField; value: unknown }) {
  const text = cellText(field.type, value);
  // Null, or a key missing from a record imported before an optional field was added.
  if (text === null) {
    return (
      <TableCell>
        <span className="sr-only">Empty</span>
      </TableCell>
    );
  }
  // cellText only reformats a well-formed YYYY-MM-DD; anything else is shown as stored.
  if (field.type === "DATE" && typeof value === "string" && text !== value) {
    return (
      <TableCell className="whitespace-nowrap tabular-nums">
        <time dateTime={value}>{text}</time>
      </TableCell>
    );
  }
  const numeric = field.type === "NUMBER";
  return (
    <TableCell className={cn(numeric && "text-right tabular-nums")}>
      <div className="max-w-64 min-w-32 truncate" title={text}>
        {text}
      </div>
    </TableCell>
  );
}

export function RecordsTab({ orgId, dataset, rawPage, onPage }: {
  orgId: string;
  dataset: Dataset;
  /** `?page=` as found in the URL. */
  rawPage: string | null;
  /** Writes the page to the URL. */
  onPage: (page: number) => void;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  // Clamped before the request, from the dataset's count, so an out-of-range ?page= never reaches the API's 400.
  const page = clampPage(rawPage, pageCount(dataset.recordCount, PAGE_SIZE, MAX_PAGES));
  useEffect(() => {
    if (rawPage !== null && rawPage !== String(page)) onPage(page);
  }, [rawPage, page, onPage]);

  const records = useQuery({
    queryKey: ["records", orgId, dataset.id, page],
    queryFn: () => api<RecordsPage>(`${apiPath`/orgs/${orgId}/datasets/${dataset.id}/records`}?page=${page}&pageSize=${PAGE_SIZE}`),
    placeholderData: keepPreviousData,
  });

  if (records.isError && !records.data) {
    return <LoadError title="Couldn't load records" retrying={records.isFetching} onRetry={() => void records.refetch()} />;
  }
  const data = records.data;
  if (data && data.total === 0) {
    return (
      <EmptyState icon={<Rows3 aria-hidden="true" />} title="No records yet" description="Records appear here after an import into this dataset finishes.">
        <Link href={`/orgs/${orgId}/imports/new?datasetId=${encodeURIComponent(dataset.id)}`} className={cn(buttonVariants(), "h-11 md:h-8")}>
          Import a CSV
        </Link>
      </EmptyState>
    );
  }

  const total = data?.total ?? dataset.recordCount;
  const pages = pageCount(total, PAGE_SIZE, MAX_PAGES);
  const fields = dataset.fields;
  return (
    <div className="flex flex-col gap-3">
      <TableFrame ref={frameRef} busy={records.isFetching} dim={records.isPlaceholderData} scrollLabel="Records table">
        <Table>
          <caption className="sr-only">
            Records in {dataset.name}, page {formatCount(page)} of {formatCount(pages)}
          </caption>
          <TableHeader>
            <TableRow>
              {fields.map((f) => (
                <TableHead key={f.id} className={cn(f.type === "NUMBER" && "text-right")}>
                  <div className="max-w-64 truncate" title={f.label}>
                    {f.label}
                  </div>
                </TableHead>
              ))}
              <TableHead>Imported</TableHead>
            </TableRow>
          </TableHeader>
          {!data ? (
            <SkeletonRows rows={5} columns={fields.length + 1} />
          ) : (
            <TableBody>
              {data.items.map((r) => (
                <TableRow key={r.id} className="*:py-3 md:*:py-2">
                  {fields.map((f) => (
                    <RecordCell key={f.id} field={f} value={r.data[f.key]} />
                  ))}
                  <TableCell className="whitespace-nowrap tabular-nums">{formatDateTime(r.createdAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          )}
        </Table>
      </TableFrame>
      {records.isError && <LoadError title="Couldn't load records" retrying={records.isFetching} onRetry={() => void records.refetch()} />}
      {data && (
        <TablePagination
          page={page}
          pages={pages}
          total={total}
          noun="records"
          onPage={(next) => {
            onPage(next);
            // The frame stays mounted (previous rows, dimmed), so the next arrow press scrolls the new page.
            frameRef.current?.focus();
          }}
        />
      )}
      {total > 10_000 && <p className="text-sm text-muted-foreground">Showing the newest 10,000 records.</p>}
    </div>
  );
}

type Template = {
  id: string;
  name: string;
  config: { mappings: { fieldKey: string; sourceColumn: string | null; transforms: unknown[] }[] };
  createdAt: string;
};

export function TemplatesTab({ orgId, dataset, panelRef }: {
  orgId: string;
  dataset: Dataset;
  /** The Templates tab panel: focus goes there after a delete, since the row is gone. */
  panelRef: React.RefObject<HTMLDivElement | null>;
}) {
  const templates = useQuery({
    queryKey: ["templates", orgId, dataset.id],
    queryFn: () => api<Template[]>(apiPath`/orgs/${orgId}/datasets/${dataset.id}/templates`),
  });
  const [target, setTarget] = useState<{ template?: Template; open: boolean }>({ open: false });
  const remove = useMutation({
    mutationFn: (t: Template) => api<void>(apiPath`/orgs/${orgId}/datasets/${dataset.id}/templates/${t.id}`, { method: "DELETE" }),
    onSuccess: () => {
      setTarget((t) => ({ ...t, open: false }));
      void templates.refetch();
      toast.success("Template deleted");
    },
    onError: (err) => {
      if (isApiError(err, 404)) void templates.refetch();
    },
  });
  const gone = isApiError(remove.error, 404);

  let content: React.ReactNode;
  if (templates.isError && !templates.data) {
    content = <LoadError title="Couldn't load templates" retrying={templates.isFetching} onRetry={() => void templates.refetch()} />;
  } else if (templates.data?.length === 0) {
    content = (
      <EmptyState
        icon={<BookmarkPlus aria-hidden="true" />}
        title="No templates yet"
        description="Save a mapping during an import to reuse it next time."
      />
    );
  } else {
    content = (
      <TableFrame busy={templates.isFetching} dim={templates.isFetching && !templates.isPending}>
        <Table>
          <caption className="sr-only">Mapping templates for {dataset.name}</caption>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead className="text-right">Fields mapped</TableHead>
              <TableHead>Created</TableHead>
              <TableHead className="w-12">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          {!templates.data ? (
            <SkeletonRows rows={3} columns={4} />
          ) : (
            <TableBody>
              {templates.data.map((t) => (
                <TableRow key={t.id} className="*:py-3 md:h-12 md:*:py-2">
                  <TableCell>
                    <div className="max-w-96 min-w-48 truncate font-medium" title={t.name}>
                      {t.name}
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(t.config.mappings.filter((m) => m.sourceColumn != null).length)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">{formatDate(t.createdAt)}</TableCell>
                  <TableCell className="w-12">
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button variant="ghost" size="icon" className="size-11 md:size-8" aria-label={`Actions for template ${t.name}`} />
                        }
                      >
                        <MoreHorizontal aria-hidden="true" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-auto">
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={() => {
                            remove.reset();
                            setTarget({ template: t, open: true });
                          }}
                        >
                          <Trash2 aria-hidden="true" />
                          Delete template
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          )}
        </Table>
      </TableFrame>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        Saved column mappings for this dataset. Save one from the Map and transform step of an import.
      </p>
      {content}
      <ConfirmDialog
        open={target.open}
        onOpenChange={(open) => setTarget((t) => ({ ...t, open }))}
        title={`Delete the template ${target.template?.name}?`}
        description="Imports that already used it keep their mappings. This can't be undone."
        confirmLabel="Delete template"
        busyLabel="Deleting..."
        busy={remove.isPending}
        error={remove.isError ? (gone ? "This template was already deleted." : errorCopy(remove.error)) : null}
        confirmDisabled={gone}
        onConfirm={() => remove.mutate(target.template!)}
        // Back to the row's actions button, unless the row is gone (deleted here or already).
        finalFocus={remove.isSuccess || gone ? panelRef : true}
      />
    </div>
  );
}
