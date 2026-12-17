"use client";

import { TriangleAlert } from "lucide-react";
import { useEffect, useRef } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { formatCount } from "@/lib/field-types";
import { ImportStatusBadge } from "./import-status-badge";
import { type Import, POLLED } from "./use-import";

const timeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: "medium" });

/** The polite announcement when a status changes during this visit (brief section 0); null for none. */
function statusMessage(imp: Import): string | null {
  switch (imp.status) {
    case "VALIDATED":
      return `Validation finished. ${formatCount(imp.validRows)} rows are ready to import and ${formatCount(imp.invalidRows)} have errors.`;
    case "PROCESSING":
      return "Importing rows.";
    case "COMPLETED":
      return `Import completed. ${formatCount(imp.successCount)} rows imported.`;
    case "COMPLETED_WITH_ERRORS":
      return `Import completed with errors. ${formatCount(imp.successCount)} rows imported, ${formatCount(imp.failedCount)} failed.`;
    case "FAILED":
      return `Import failed. ${imp.lastError ?? ""}`.trim();
    case "CANCELLED":
      return "Import cancelled.";
    default:
      return null;
  }
}

function ImportStatusLine({ imp }: { imp: Import }) {
  const n = formatCount;
  if (imp.status === "FAILED") {
    return (
      <Alert variant="destructive" role={undefined}>
        <AlertTitle>Import failed</AlertTitle>
        <AlertDescription>
          {imp.lastError && <p>{imp.lastError}</p>}
          <p>
            Rows already imported are kept.{" "}
            {imp.checkpointRow > 0 ? `Retrying continues from row ${n(imp.checkpointRow + 1)}.` : "Retrying starts from the first row."}
          </p>
        </AlertDescription>
      </Alert>
    );
  }
  const lines: Partial<Record<Import["status"], string>> = {
    PENDING: "Waiting in the queue.",
    PROCESSING: imp.cancelRequestedAt
      ? "Stopping after the current batch. Rows already imported stay in the dataset."
      : "Importing in batches. You can leave this page; it keeps running.",
    COMPLETED: `All ${n(imp.successCount)} valid rows were imported.`,
    COMPLETED_WITH_ERRORS: `${n(imp.failedCount)} rows could not be imported. Download them, fix the values and import them again.`,
    CANCELLED:
      imp.successCount > 0
        ? `Import cancelled. ${n(imp.successCount)} rows imported before it stopped are kept.`
        : "Import cancelled before any rows were imported.",
  };
  return lines[imp.status] ? <p className="text-sm">{lines[imp.status]}</p> : null;
}

function ValidateStatusLine({ imp }: { imp: Import }) {
  if (imp.status === "VALIDATED") {
    return (
      <p className="text-sm tabular-nums">
        Validation finished: {formatCount(imp.validRows)} rows are ready to import and {formatCount(imp.invalidRows)} have errors.
      </p>
    );
  }
  if (imp.status === "DRAFT" && imp.lastError) {
    // Seen during this visit (a resumed failed draft opens step 4 instead), so it's announced.
    return (
      <Alert variant="destructive">
        <AlertTitle>Validation didn&apos;t finish</AlertTitle>
        <AlertDescription>{imp.lastError}</AlertDescription>
      </Alert>
    );
  }
  return <p className="text-sm">Validation runs in the background, so you can leave this page and come back to it.</p>;
}

/**
 * Design-system section 11 (brief sections 0, 1 step 5 and 3). "validate": the wizard's Validate step, no
 * actions or counts. "import": the detail page, which passes its actions. Announces status changes and the
 * 25/50/75% milestones seen during this visit through the page's `announce`, never the state found on load.
 * `staleSince`: when the last good poll landed, while polling fails. `badgeRef`: a focus target around the
 * badge, for when the focused action unmounts (detail page, brief section 3).
 */
export function ImportProgress({ imp, mode, announce, staleSince, actions, badgeRef }: {
  imp: Import;
  mode: "validate" | "import";
  announce: (message: string) => void;
  staleSince: number | null;
  actions?: React.ReactNode;
  badgeRef?: React.Ref<HTMLDivElement>;
}) {
  const pct = imp.rowCount > 0 ? Math.floor((imp.processedRows / imp.rowCount) * 100) : 0;
  const line = `${formatCount(imp.processedRows)} of ${formatCount(imp.rowCount)} rows ${mode === "validate" ? "checked" : "processed"} (${pct}%)`;

  const prev = useRef<{ id: string; status: Import["status"]; level: number; cancel: boolean } | null>(null);
  useEffect(() => {
    const level = Math.min(75, Math.floor(pct / 25) * 25);
    const p = prev.current;
    const next = { id: imp.id, status: imp.status, level, cancel: imp.cancelRequestedAt !== null };
    prev.current = next;
    if (!p || p.id !== imp.id) return;
    // A new run (validation or import start, a retry) begins at its current level; otherwise keep the highest.
    const newRun = POLLED.has(imp.status) && !POLLED.has(p.status);
    if (!newRun) next.level = Math.max(level, p.level);
    if (imp.status !== p.status) {
      const message = statusMessage(imp);
      if (message) announce(message);
    } else if (next.cancel && !p.cancel && imp.status === "PROCESSING") {
      announce("Cancelling. The import stops after the current batch.");
    } else if (POLLED.has(imp.status) && level > p.level) {
      announce(`${mode === "validate" ? "Validation" : "Import"} ${level}% done.`);
    }
  }, [imp, pct, mode, announce]);

  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div ref={badgeRef} tabIndex={badgeRef ? -1 : undefined} className="outline-none">
            <ImportStatusBadge status={imp.status} />
          </div>
          {actions}
        </div>
        <div className="flex flex-col gap-2">
          <Progress
            value={pct}
            aria-label={mode === "validate" ? "Validation progress" : "Import progress"}
            getAriaValueText={() => line}
            className="*:data-[slot=progress-track]:h-2"
          />
          <p className="text-sm tabular-nums">{line}</p>
          {staleSince !== null && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
              Can&apos;t reach the server. Showing the update from {timeFormat.format(staleSince)}. Retrying.
            </p>
          )}
        </div>
        {mode === "import" && (
          <dl className="grid grid-cols-3 gap-4">
            {(
              [
                ["Processed", imp.processedRows],
                ["Imported", imp.successCount],
                ["Failed", imp.failedCount],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex flex-col gap-1">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="text-2xl font-semibold tabular-nums">{formatCount(value)}</dd>
              </div>
            ))}
          </dl>
        )}
        {mode === "validate" ? <ValidateStatusLine imp={imp} /> : <ImportStatusLine imp={imp} />}
      </CardContent>
    </Card>
  );
}
