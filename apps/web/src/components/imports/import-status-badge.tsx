import { Ban, CircleCheck, CircleX, Clock, FilePen, ListChecks, LoaderCircle, type LucideIcon, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type ImportStatus =
  | "DRAFT"
  | "VALIDATING"
  | "VALIDATED"
  | "PENDING"
  | "PROCESSING"
  | "COMPLETED"
  | "COMPLETED_WITH_ERRORS"
  | "FAILED"
  | "CANCELLED";

const tones = {
  neutral: "bg-muted text-muted-foreground",
  info: "border-info/30 bg-info/10 text-info",
  success: "border-success/30 bg-success/10 text-success",
  warning: "border-warning/30 bg-warning/10 text-warning",
  destructive: "border-destructive/30 bg-destructive/10 text-destructive",
};

/** Design-system section 7: the single source for an import status's label, tone and icon. */
export const importStatuses: Record<ImportStatus, { label: string; tone: keyof typeof tones; icon: LucideIcon; spin?: boolean }> = {
  DRAFT: { label: "Draft", tone: "neutral", icon: FilePen },
  VALIDATING: { label: "Validating", tone: "info", icon: LoaderCircle, spin: true },
  VALIDATED: { label: "Validated", tone: "info", icon: ListChecks },
  PENDING: { label: "Queued", tone: "neutral", icon: Clock },
  PROCESSING: { label: "Processing", tone: "info", icon: LoaderCircle, spin: true },
  COMPLETED: { label: "Completed", tone: "success", icon: CircleCheck },
  COMPLETED_WITH_ERRORS: { label: "Completed with errors", tone: "warning", icon: TriangleAlert },
  FAILED: { label: "Failed", tone: "destructive", icon: CircleX },
  CANCELLED: { label: "Cancelled", tone: "neutral", icon: Ban },
};

export function ImportStatusBadge({ status }: { status: ImportStatus }) {
  const { label, tone, icon: Icon, spin } = importStatuses[status];
  return (
    <Badge variant="outline" className={cn("gap-1 whitespace-nowrap [&>svg]:size-3.5!", tones[tone])}>
      <Icon aria-hidden="true" className={cn(spin && "animate-spin")} />
      {label}
    </Badge>
  );
}
