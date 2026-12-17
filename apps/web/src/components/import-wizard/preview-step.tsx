import { ActionBar, barButton } from "@/components/action-bar";
import { TableFrame } from "@/components/members/parts";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { countOf, formatBytes, formatCount } from "@/lib/field-types";

export type SampleRow = { rowNumber: number; cells: string[] };

/** Step 3 (brief section 1): the first rows exactly as they are in the file. */
export function PreviewStep({ draft, sample, onBack, onNext }: {
  draft: { fileName: string; fileSize: number; rowCount: number; headers: string[] };
  /** From the upload, or rebuilt from a preview's raw cells on resume; null until one exists. */
  sample: SampleRow[] | null;
  onBack: () => void;
  onNext: () => void;
}) {
  const { fileName, headers } = draft;
  return (
    <>
      <p className="text-sm wrap-anywhere tabular-nums">
        {fileName}: {countOf(draft.rowCount, "row")}, {countOf(headers.length, "column")}, {formatBytes(draft.fileSize)}.
      </p>
      {sample ? (
        <div className="flex flex-col gap-3">
          <TableFrame busy={false} scrollLabel="File preview">
            <Table>
              <caption className="sr-only">
                First {formatCount(sample.length)} rows of {fileName}
              </caption>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-right">Row</TableHead>
                  {headers.map((h, i) => (
                    <TableHead key={i} className="font-mono text-sm whitespace-nowrap">
                      {h}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {sample.map((r) => (
                  <TableRow key={r.rowNumber} className="*:py-3 md:*:py-2">
                    <TableCell className="text-right tabular-nums">{formatCount(r.rowNumber)}</TableCell>
                    {headers.map((_, i) => (
                      <TableCell key={i} className="font-mono text-sm whitespace-nowrap">
                        {r.cells[i] ? (
                          <div className="max-w-48 truncate" title={r.cells[i]}>
                            {r.cells[i]}
                          </div>
                        ) : (
                          <span className="sr-only">Empty</span>
                        )}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableFrame>
          {draft.rowCount > sample.length && (
            <p className="text-sm text-muted-foreground tabular-nums">
              Showing the first {formatCount(sample.length)} of {formatCount(draft.rowCount)} rows.
            </p>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <ul aria-label="Columns" className="flex flex-wrap gap-2">
            {headers.map((h, i) => (
              <li key={i} className="rounded-md border px-2 py-1 font-mono text-sm wrap-anywhere">
                {h}
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted-foreground">
            Sample rows are shown only right after the upload. The column names above are what the mapping uses.
          </p>
        </div>
      )}
      <ActionBar>
        <Button variant="outline" className={barButton} onClick={onBack}>
          Back
        </Button>
        <Button className={barButton} onClick={onNext}>
          Next
        </Button>
      </ActionBar>
    </>
  );
}
