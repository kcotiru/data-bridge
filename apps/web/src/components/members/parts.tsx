import { CalendarX, Hourglass, type LucideIcon } from "lucide-react";
import { Spinner } from "@/components/spinner";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { TableBody, TableCell, TableRow } from "@/components/ui/table";
import { formatter } from "@/lib/intl";
import { type Role, roles } from "@/lib/roles";
import { cn } from "@/lib/utils";

export function RoleBadge({ role }: { role: Role }) {
  return <Badge variant="outline">{roles[role].label}</Badge>;
}

export type InvitationStatus = "PENDING" | "EXPIRED";

// Design-system section 6: same shape and tone classes as ImportStatusBadge (section 7).
const invitationStatus: Record<InvitationStatus, { label: string; icon: LucideIcon; tone: string }> = {
  PENDING: { label: "Pending", icon: Hourglass, tone: "border-info/30 bg-info/10 text-info" },
  EXPIRED: { label: "Expired", icon: CalendarX, tone: "bg-muted text-muted-foreground" },
};

export function InvitationStatusBadge({ status }: { status: InvitationStatus }) {
  const { label, icon: Icon, tone } = invitationStatus[status];
  return (
    <Badge variant="outline" className={cn("[&>svg]:size-3.5!", tone)}>
      <Icon aria-hidden="true" />
      {label}
    </Badge>
  );
}

const dateFormat = formatter((locale, timeZone) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone }));
const dateTimeFormat = formatter((locale, timeZone) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone }));
export const formatDate = (iso: string) => dateFormat().format(new Date(iso));
export const formatDateTime = (iso: string) => dateTimeFormat().format(new Date(iso));

/** Rows of h-4 bars under the real header while the list loads; the caller sets aria-busy. */
export function SkeletonRows({ rows, columns }: { rows: number; columns: number }) {
  return (
    <TableBody>
      {Array.from({ length: rows }, (_, r) => (
        <TableRow key={r}>
          {Array.from({ length: columns }, (_, c) => (
            <TableCell key={c} className="py-3">
              <Skeleton className="h-4 w-full min-w-16" />
            </TableCell>
          ))}
        </TableRow>
      ))}
    </TableBody>
  );
}

export function LoadError({ title, onRetry, retrying }: { title: string; onRetry: () => void; retrying: boolean }) {
  return (
    <Alert variant="destructive">
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>Check your connection and try again.</AlertDescription>
      <AlertAction>
        <Button variant="outline" size="sm" disabled={retrying} focusableWhenDisabled={retrying} onClick={onRetry}>
          {retrying && <Spinner />}
          Try again
        </Button>
      </AlertAction>
    </Alert>
  );
}

/** Table frame: rounded border, refetch dimming, and a focusable scroll region when no cell has a control. */
export function TableFrame({ busy, dim, scrollLabel, ref, children }: {
  busy: boolean;
  /** A background refetch: keep the rows, dimmed. */
  dim?: boolean;
  /** Set when the table has no focusable content, so keyboard users can still scroll it at 390. */
  scrollLabel?: string;
  /** The scroll div: the records table focuses it after a page change. */
  ref?: React.Ref<HTMLDivElement>;
  children: React.ReactNode;
}) {
  return (
    <div
      ref={ref}
      aria-busy={busy || undefined}
      tabIndex={scrollLabel ? 0 : undefined}
      role={scrollLabel ? "region" : undefined}
      aria-label={scrollLabel}
      // The stock Table wraps itself in an overflow container that can't take props; scroll here instead.
      className={cn(
        "overflow-x-auto rounded-lg border outline-none focus-visible:ring-3 focus-visible:ring-ring/50 *:data-[slot=table-container]:overflow-visible",
        dim && "opacity-60",
      )}
    >
      {children}
    </div>
  );
}
