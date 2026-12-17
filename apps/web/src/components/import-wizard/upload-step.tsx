"use client";

import { FileUp } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { ActionBar, barButton } from "@/components/action-bar";
import type { ImportConfig } from "@/components/imports/use-import";
import { Spinner } from "@/components/spinner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { useUnsavedChangesGuard } from "@/components/unsaved-changes-guard";
import { api, ApiError, apiPath, errorCopy, isApiError } from "@/lib/api";
import { countOf, formatBytes } from "@/lib/field-types";
import { cn } from "@/lib/utils";
import { fileProblem } from "./logic";

export type UploadResult = {
  id: string;
  fileName: string;
  fileSize: number;
  headers: string[];
  sampleRows: string[][];
  rowCount: number;
  suggestedConfig: ImportConfig;
};
type ZoneError = { title?: string; description: string };

function uploadError(err: unknown): ZoneError {
  if (isApiError(err, 413, "FILE_TOO_LARGE")) {
    return { title: "This file is too large", description: "It's larger than 20 MB. Split it into smaller files and import each one." };
  }
  if (isApiError(err, 422, "TOO_MANY_ROWS")) {
    return { title: "This file has too many rows", description: "It has more than 100,000 rows. Split it into smaller files and import each one." };
  }
  if (isApiError(err, 422, "INVALID_FILE")) return { title: "This file can't be imported", description: `${(err as ApiError).message}.` };
  if (isApiError(err, 404)) return { title: "This dataset no longer exists", description: "Go back and choose another one." };
  return { title: "Couldn't upload the file", description: errorCopy(err) };
}

/** The drop zone: a label around a visually hidden file input, so the picker never needs a drag (WCAG 2.5.7). */
function DropZone({ orgId, datasetId, describedBy, announce, onUploaded, onMissingDataset }: {
  orgId: string;
  datasetId: string;
  describedBy: string;
  announce: (message: string) => void;
  onUploaded: (res: UploadResult) => void;
  onMissingDataset: () => void;
}) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<ZoneError | null>(null);
  const guard = useUnsavedChangesGuard(uploading !== null, {
    description: `The upload of ${uploading} will stop.`,
    onDiscard: () => abortRef.current?.abort(),
  });

  // A drop that misses the zone must never open the file in the tab.
  useEffect(() => {
    const stop = (e: DragEvent) => e.preventDefault();
    window.addEventListener("dragover", stop);
    window.addEventListener("drop", stop);
    return () => {
      window.removeEventListener("dragover", stop);
      window.removeEventListener("drop", stop);
    };
  }, []);

  const start = async (files: File[]) => {
    if (uploading) return;
    const problem = fileProblem(files);
    if (problem) {
      setError({ description: problem });
      inputRef.current?.focus();
      return;
    }
    const file = files[0];
    const body = new FormData();
    body.append("datasetId", datasetId); // before the file: the API rejects the other order
    body.append("file", file);
    const abort = new AbortController();
    abortRef.current = abort;
    setError(null);
    setUploading(file.name);
    announce(`Uploading ${file.name}...`);
    try {
      const res = await api<UploadResult>(apiPath`/orgs/${orgId}/imports`, { method: "POST", body, signal: abort.signal, direct: true });
      setUploading(null);
      onUploaded(res);
    } catch (err) {
      setUploading(null);
      if (abort.signal.aborted) return;
      if (isApiError(err, 404)) onMissingDataset();
      setError(uploadError(err));
      inputRef.current?.focus();
    } finally {
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const errorId = `${id}-error`;
  return (
    <>
      <label
        onDragOver={(e) => {
          e.preventDefault();
          if (!uploading) setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void start(Array.from(e.dataTransfer.files));
        }}
        className={cn(
          "flex cursor-pointer flex-col items-center gap-3 rounded-lg border border-dashed px-4 py-8 text-center text-sm hover:bg-muted/50",
          "has-[input:focus-visible]:border-ring has-[input:focus-visible]:ring-3 has-[input:focus-visible]:ring-ring/50",
          dragging && "border-ring bg-muted/50",
          uploading && "cursor-default opacity-60",
        )}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          aria-label="Choose a CSV file"
          aria-describedby={error ? `${describedBy} ${errorId}` : describedBy}
          aria-disabled={uploading ? true : undefined}
          // aria-disabled, never native disabled: focus stays on the input while the upload runs.
          onClick={(e) => uploading && e.preventDefault()}
          onKeyDown={(e) => uploading && (e.key === "Enter" || e.key === " ") && e.preventDefault()}
          onChange={(e) => void start(Array.from(e.target.files ?? []))}
        />
        {uploading ? (
          <span className="flex items-center gap-2 [&_svg]:size-4">
            <Spinner />
            <span className="wrap-anywhere">Uploading {uploading}...</span>
          </span>
        ) : (
          <>
            <FileUp aria-hidden="true" className="size-6 text-muted-foreground" />
            <span>{dragging ? "Drop the file to upload it" : "Drag and drop a CSV file here"}</span>
            <span aria-hidden="true" className={cn(buttonVariants(), "h-11 md:h-8")}>
              Choose a CSV file
            </span>
          </>
        )}
      </label>
      {error && (
        <Alert id={errorId} variant="destructive">
          {error.title && <AlertTitle>{error.title}</AlertTitle>}
          <AlertDescription className="wrap-anywhere">{error.description}</AlertDescription>
        </Alert>
      )}
      {guard.dialog}
    </>
  );
}

/** Step 2 (brief section 1). With a draft: the file summary and "Upload a different file". */
export function UploadStep({ orgId, datasetId, draft, describedBy, announce, onUploaded, onMissingDataset, onReplace, onBack, onNext }: {
  orgId: string;
  datasetId: string;
  draft: { fileName: string; fileSize: number; rowCount: number; headers: string[] } | null;
  /** The step description's id, which also describes the file input. */
  describedBy: string;
  announce: (message: string) => void;
  onUploaded: (res: UploadResult) => void;
  onMissingDataset: () => void;
  onReplace: () => void;
  onBack: () => void;
  onNext: () => void;
}) {
  return (
    <>
      {draft ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm wrap-anywhere tabular-nums">
            {draft.fileName}, {formatBytes(draft.fileSize)}, {countOf(draft.rowCount, "row")}, {countOf(draft.headers.length, "column")}
          </p>
          <Button variant="outline" className="h-11 md:h-8" onClick={onReplace}>
            Upload a different file
          </Button>
        </div>
      ) : (
        <DropZone
          orgId={orgId}
          datasetId={datasetId}
          describedBy={describedBy}
          announce={announce}
          onUploaded={onUploaded}
          onMissingDataset={onMissingDataset}
        />
      )}
      <ActionBar>
        <Button variant="outline" className={barButton} onClick={onBack}>
          Back
        </Button>
        {draft && (
          <Button className={barButton} onClick={onNext}>
            Next
          </Button>
        )}
      </ActionBar>
    </>
  );
}
