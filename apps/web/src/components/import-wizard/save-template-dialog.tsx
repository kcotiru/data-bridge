"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod/mini";
import { FormField, useInvalidSubmitStatus } from "@/components/form-field";
import type { ImportConfig } from "@/components/imports/use-import";
import { Spinner } from "@/components/spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, apiPath, errorCopy, isApiError } from "@/lib/api";

const schema = z.object({ name: z.string().check(z.trim(), z.minLength(1, "Enter a name."), z.maxLength(100, "Name can be up to 100 characters.")) });
type Values = z.infer<typeof schema>;

/** Saves the current mapping as it is, complete or not (brief section 1, template bar). */
export function SaveTemplateDialog({ orgId, datasetId, datasetName, getConfig, open, onOpenChange, finalFocus }: {
  orgId: string;
  datasetId: string;
  datasetName: string;
  getConfig: () => ImportConfig;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  finalFocus: React.RefObject<HTMLButtonElement | null>;
}) {
  const queryClient = useQueryClient();
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: "" } });
  const { errors, isSubmitting } = form.formState;
  const invalidStatus = useInvalidSubmitStatus(errors);
  const [serverError, setServerError] = useState<string | null>(null);

  const close = () => {
    onOpenChange(false);
    form.reset();
    setServerError(null);
  };

  const onSubmit = async (v: Values) => {
    setServerError(null);
    try {
      await api(apiPath`/orgs/${orgId}/datasets/${datasetId}/templates`, {
        method: "POST",
        body: JSON.stringify({ name: v.name, config: getConfig() }),
      });
      void queryClient.invalidateQueries({ queryKey: ["templates", orgId, datasetId] });
      close();
      toast.success("Template saved");
    } catch (err) {
      if (isApiError(err, 409, "NAME_TAKEN")) {
        const message = `A template with this name already exists for ${datasetName}.`;
        form.setError("name", { message }, { shouldFocus: true });
        invalidStatus.announce(message);
      } else setServerError(errorCopy(err));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !isSubmitting && close()}>
      <DialogContent finalFocus={finalFocus} className="wrap-anywhere">
        <form noValidate onSubmit={form.handleSubmit(onSubmit, invalidStatus.onInvalid)} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Save as template</DialogTitle>
            <DialogDescription>
              Saves the column for each field and its transforms, so the next import into {datasetName} can reuse them.
            </DialogDescription>
          </DialogHeader>
          {invalidStatus.status}
          <FormField id="template-name" label="Name" maxLength={100} autoComplete="off" error={errors.name?.message} {...form.register("name")} />
          {serverError && (
            <Alert variant="destructive">
              <AlertDescription>{serverError}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={isSubmitting} focusableWhenDisabled={isSubmitting} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting} focusableWhenDisabled={isSubmitting}>
              {isSubmitting && <Spinner />}
              {isSubmitting ? "Saving..." : "Save template"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
