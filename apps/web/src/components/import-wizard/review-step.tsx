"use client";

import { useId } from "react";
import { ActionBar, barButton } from "@/components/action-bar";
import type { Dataset } from "@/components/datasets/schema";
import { ErrorsSection } from "@/components/imports/errors-section";
import type { Import } from "@/components/imports/use-import";
import { Spinner } from "@/components/spinner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatCount } from "@/lib/field-types";
import { type ActionError, StepAlert } from "./map-step";

export const NO_VALID_ROWS = "No valid rows to import. Fix the file and upload it again.";

/** Step 6 (brief section 1): the summary card, the row errors and Start import. */
export function ReviewStep({ orgId, draft, dataset, start, onBack }: {
  orgId: string;
  draft: Import;
  dataset: Dataset;
  start: { busy: boolean; error: ActionError | null; run: () => void };
  onBack: () => void;
}) {
  const id = useId();
  const n = formatCount;
  const none = draft.validRows === 0;
  return (
    <>
      <Card>
        <CardContent className="flex flex-col gap-4">
          <dl className="grid grid-cols-3 gap-4">
            {(
              [
                ["Rows in file", draft.rowCount],
                ["Ready to import", draft.validRows],
                ["With errors", draft.invalidRows],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex flex-col gap-1">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="text-2xl font-semibold tabular-nums">{n(value)}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-col gap-2 text-sm">
            <p className="tabular-nums">
              {draft.invalidRows > 0
                ? `${n(draft.invalidRows)} rows with errors will be skipped. After the import you can download them with their errors, fix them and import them again.`
                : "Every row passed validation."}
            </p>
            {dataset.fields.some((f) => f.unique) && (
              <p>Unique values are checked again while importing, so a few more rows can fail if someone imports the same values first.</p>
            )}
          </div>
        </CardContent>
      </Card>
      <ErrorsSection orgId={orgId} importId={draft.id} fields={dataset.fields} />
      {start.error && <StepAlert error={start.error} />}
      <ActionBar status={none ? NO_VALID_ROWS : null} statusId={`${id}-why`} statusVisible>
        <Button variant="outline" className={barButton} onClick={onBack}>
          Back
        </Button>
        <Button
          className={barButton}
          disabled={none || start.busy}
          focusableWhenDisabled={none || start.busy}
          aria-describedby={none ? `${id}-why` : undefined}
          onClick={start.run}
        >
          {start.busy && <Spinner />}
          {start.busy ? "Starting..." : "Start import"}
        </Button>
      </ActionBar>
    </>
  );
}
