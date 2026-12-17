import { SkeletonRows, TableFrame } from "@/components/members/parts";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fieldTypes, formatCount } from "@/lib/field-types";
import type { Dataset } from "./schema";

/** The fields as a read-only table: the Schema tab for Members, and step 1 of the import wizard. */
export function SchemaTable({ dataset }: { dataset: Dataset | undefined }) {
  return (
    <TableFrame busy={!dataset} scrollLabel="Fields table">
      <Table>
        {dataset && <caption className="sr-only">Fields in {dataset.name}</caption>}
        <TableHeader>
          <TableRow>
            <TableHead className="w-12 text-right">#</TableHead>
            <TableHead>Label</TableHead>
            <TableHead>Key</TableHead>
            <TableHead>Type</TableHead>
            <TableHead>Required</TableHead>
            <TableHead>Unique</TableHead>
          </TableRow>
        </TableHeader>
        {!dataset ? (
          <SkeletonRows rows={5} columns={6} />
        ) : (
          <TableBody>
            {dataset.fields.map((f, i) => (
              <TableRow key={f.id} className="*:py-3 md:*:py-2">
                <TableCell className="text-right tabular-nums">{formatCount(i + 1)}</TableCell>
                <TableCell>
                  <div className="max-w-64 min-w-40 truncate font-medium" title={f.label}>
                    {f.label}
                  </div>
                </TableCell>
                <TableCell>{f.key}</TableCell>
                <TableCell>{fieldTypes[f.type].label}</TableCell>
                <TableCell>{f.required ? "Yes" : "No"}</TableCell>
                <TableCell>{f.unique ? "Yes" : "No"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        )}
      </Table>
    </TableFrame>
  );
}
