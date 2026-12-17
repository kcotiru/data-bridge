"use client";

import { Spinner } from "@/components/spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  /** Default "Cancel". */
  cancelLabel?: string;
  /** The progressive label while `busy` ("Removing..."). */
  busyLabel?: string;
  variant?: "default" | "destructive";
  /** Default false: a local action (Discard changes) has no busy state. */
  busy?: boolean;
  /** Shown in the dialog body; the request's own copy. */
  error?: string | null;
  /** After an error that a retry can't fix (409, 403). Cancel stays enabled. */
  confirmDisabled?: boolean;
  onConfirm: () => void;
  /** Where focus goes on close, when the trigger may be gone (removed row). Default: the trigger. */
  finalFocus?: React.ComponentProps<typeof AlertDialogContent>["finalFocus"];
};

/**
 * The confirm step for Make owner, Remove member, Revoke invitation and Leave organization. Cancel is
 * first in the DOM, so it gets focus on open. A destructive request locks both buttons and Esc.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel = "Cancel",
  busyLabel,
  variant = "destructive",
  busy = false,
  error,
  confirmDisabled,
  onConfirm,
  finalFocus,
}: Props) {
  const locked = busy && variant === "destructive";
  return (
    <AlertDialog open={open} onOpenChange={(next) => (next || !locked) && onOpenChange(next)}>
      {/* wrap-anywhere: titles, descriptions and errors quote user-chosen names (a dataset, template or
          member), and a long unbroken one would otherwise push the dialog and its buttons off-screen. */}
      <AlertDialogContent finalFocus={finalFocus} className="wrap-anywhere">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <AlertDialogFooter>
          <Button variant="outline" disabled={locked} focusableWhenDisabled={locked} onClick={() => onOpenChange(false)}>
            {cancelLabel}
          </Button>
          <Button
            variant={variant}
            disabled={busy || confirmDisabled}
            // Stays focusable when an error disables it: native disabled would drop focus to <body>.
            focusableWhenDisabled={busy || confirmDisabled}
            onClick={onConfirm}
          >
            {busy && <Spinner />}
            {busy ? busyLabel : confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
