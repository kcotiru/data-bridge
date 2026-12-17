import { cn } from "@/lib/utils";

export const barButton = "h-11 flex-1 sm:h-8 sm:flex-none";

/**
 * The form's last child, so it sticks while the form is on screen (design-system section 15 scroll padding).
 * `status` shows from sm up; with `statusVisible` it also shows below sm, as a full-width first line
 * (the wizard's Start import reason, which the button points at through `statusId`).
 */
export function ActionBar({ status, statusId, statusVisible, children }: {
  status?: string | null;
  statusId?: string;
  statusVisible?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div data-sticky-actions className="sticky bottom-0 z-10 flex flex-wrap items-center gap-2 border-t bg-background py-3 sm:justify-end">
      {status && (
        <p id={statusId} className={cn("mr-auto text-sm text-muted-foreground", statusVisible ? "basis-full sm:basis-auto" : "hidden sm:block")}>
          {status}
        </p>
      )}
      {children}
    </div>
  );
}
