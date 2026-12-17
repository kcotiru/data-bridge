"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Spinner } from "@/components/spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { api, apiPath, errorCopy, isApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { ImportStatus } from "./import-status-badge";
import { importActions } from "./logic";
import { type Import, importKey } from "./use-import";

// Full width and 44 px at 390, on the badge's line above sm (brief section 3).
const action = "h-11 w-full sm:w-auto md:h-8";

const cancelCopy = {
  RUNNING: {
    description: "Rows already imported stay in the dataset. Processing stops at the end of the current batch.",
    cancelLabel: "Keep importing",
  },
  FAILED: {
    description: "It won't be retried. Rows already imported stay in the dataset, and its fields can be edited again.",
    cancelLabel: "Don't cancel",
  },
};

/**
 * The detail card's actions (brief sections 0 and 3), in DOM order Retry, Cancel, Download. `badgeRef` takes
 * focus when the focused action unmounts (Retry after a retry, Cancel after a cancel).
 */
export function ImportActions({ orgId, imp, badgeRef }: { orgId: string; imp: Import; badgeRef: React.RefObject<HTMLDivElement | null> }) {
  const queryClient = useQueryClient();
  const key = importKey(orgId, imp.id);
  const { retry: canRetry, cancel: cancelState, download } = importActions(imp);
  const cancelRef = useRef<HTMLButtonElement>(null);
  // The copy is fixed when the dialog opens, so a status change under it doesn't rewrite it.
  const [confirming, setConfirming] = useState<keyof typeof cancelCopy | null>(null);
  const refetch = () => void queryClient.invalidateQueries({ queryKey: key });

  const settle = (status: ImportStatus, patch: Partial<Import>) => {
    queryClient.setQueryData<Import>(key, (old) => old && { ...old, ...patch, status });
    for (const queryKey of [["imports", orgId], ["dashboard", orgId], ["dataset", orgId, imp.datasetId]]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  };

  const cancel = useMutation({
    mutationFn: () => api<{ id: string; status: ImportStatus }>(apiPath`/orgs/${orgId}/imports/${imp.id}/cancel`, { method: "POST" }),
    onSuccess: ({ status }) => {
      settle(status, status === "PROCESSING" ? { cancelRequestedAt: imp.cancelRequestedAt ?? new Date().toISOString() } : {});
      // CANCELLED isn't polled, so read the row once for its finish time.
      if (status === "CANCELLED") refetch();
      setConfirming(null);
    },
    onError: (err) => isApiError(err, 409) && refetch(),
  });

  const retry = useMutation({
    mutationFn: () => api<{ id: string; status: ImportStatus }>(apiPath`/orgs/${orgId}/imports/${imp.id}/retry`, { method: "POST" }),
    onSuccess: ({ status }) => {
      // PENDING is polled again from here.
      settle(status, { finishedAt: null, cancelRequestedAt: null, lastError: null });
      toast.success("Import queued again");
      badgeRef.current?.focus();
    },
    // 409: changed elsewhere; 503: the API put it back to FAILED with a new lastError.
    onError: refetch,
  });

  let retryError: string | null = null;
  if (retry.error) {
    if (isApiError(retry.error, 409, "INVALID_STATE")) retryError = "This import changed in another tab or window. The page now shows its current status.";
    else if (isApiError(retry.error, 503, "QUEUE_UNAVAILABLE")) retryError = "The import couldn't be restarted. Try again.";
    else retryError = errorCopy(retry.error);
  }
  const cancelError = cancel.error
    ? isApiError(cancel.error, 409, "INVALID_STATE")
      ? "This import already finished, so it can't be cancelled."
      : errorCopy(cancel.error)
    : null;

  const copy = cancelCopy[confirming ?? "RUNNING"];
  return (
    <>
      {(canRetry || cancelState || download) && (
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:justify-end">
          {canRetry && (
            <Button className={action} disabled={retry.isPending} focusableWhenDisabled={retry.isPending} onClick={() => retry.mutate()}>
              {retry.isPending && <Spinner />}
              {retry.isPending ? "Retrying..." : "Retry import"}
            </Button>
          )}
          {cancelState && (
            // One element for both states, so focus stays on it when it turns into "Cancelling...".
            <Button
              ref={cancelRef}
              variant="outline"
              className={action}
              disabled={cancelState === "cancelling"}
              focusableWhenDisabled
              onClick={() => {
                cancel.reset();
                setConfirming(imp.status === "FAILED" ? "FAILED" : "RUNNING");
              }}
            >
              {cancelState === "cancelling" && <Spinner />}
              {cancelState === "cancelling" ? "Cancelling..." : "Cancel import"}
            </Button>
          )}
          {download && (
            // ponytail: a plain link streams the file without holding it in memory, but an error response (429 after
            // 10 downloads a minute or 2 at once, or a 401) isn't shown inline; the browser handles it. Move to a
            // fetch + Response.body stream if users hit it.
            <a
              href={`/api${apiPath`/orgs/${orgId}/imports/${imp.id}/failed-rows.csv`}`}
              download
              className={cn(buttonVariants({ variant: "outline" }), action)}
            >
              <Download aria-hidden="true" />
              Download failed rows
            </a>
          )}
        </div>
      )}
      {retryError && (
        <Alert variant="destructive" role="alert" className="basis-full">
          <AlertDescription>{retryError}</AlertDescription>
        </Alert>
      )}
      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
        title="Cancel this import?"
        description={copy.description}
        cancelLabel={copy.cancelLabel}
        confirmLabel="Cancel import"
        busyLabel="Cancelling..."
        busy={cancel.isPending}
        error={cancelError}
        confirmDisabled={isApiError(cancel.error, 409)}
        onConfirm={() => cancel.mutate()}
        // Back to the trigger while it exists (it turns into "Cancelling..."), else to the badge.
        finalFocus={() => (cancelRef.current?.isConnected ? cancelRef.current : badgeRef.current)}
      />
    </>
  );
}
