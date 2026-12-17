import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatCount } from "@/lib/field-types";

const button = "size-11 sm:size-auto sm:h-8";

/** Design-system section 10 pagination. Icon-only below sm; the aria-label contains the visible word above it. */
export function TablePagination({ page, pages, total, noun, onPage }: {
  page: number;
  pages: number;
  total: number;
  noun: "records" | "imports" | "errors";
  onPage: (page: number) => void;
}) {
  const of = `${formatCount(page)} of ${formatCount(pages)}`;
  return (
    <nav aria-label="Pagination" className="flex items-center justify-between gap-4">
      <p className="text-sm text-muted-foreground tabular-nums">
        <span className="sm:hidden">Page {of}</span>
        <span className="hidden sm:inline">
          {formatCount(total)} {noun}, page {of}
        </span>
      </p>
      <div className="flex gap-2">
        <Button variant="outline" className={button} aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft aria-hidden="true" />
          <span className="hidden sm:inline">Previous</span>
        </Button>
        <Button variant="outline" className={button} aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          <span className="hidden sm:inline">Next</span>
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
    </nav>
  );
}
