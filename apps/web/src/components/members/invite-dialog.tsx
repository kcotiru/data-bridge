"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { Check, CircleCheck, Copy, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod/mini";
import { FormField, useInvalidSubmitStatus } from "@/components/form-field";
import { Spinner } from "@/components/spinner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, apiPath, errorCopy, isApiError, validationErrors } from "@/lib/api";
import { grantableRoles, type Role, roles } from "@/lib/roles";
import { formatDateTime } from "./parts";

const invalidEmail = "Enter a valid email address.";
const schema = z.object({
  email: z.pipe(z.string().check(z.trim()), z.email(invalidEmail).check(z.maxLength(254, invalidEmail))),
  role: z.enum(["OWNER", "ADMIN", "MEMBER"]),
});
type Values = z.infer<typeof schema>;

type Created = { url: string; email: string; expiresAt: string };
type CopyStatus = "copied" | "failed";

/**
 * Create an invitation link, then show it once. The link lives only in this component's state (not
 * the query cache, URL or storage) and is dropped when the dialog closes.
 */
export function InviteDialog({ orgId, orgName, viewerRole, open, onOpenChange, finalFocus }: {
  orgId: string;
  orgName: string;
  viewerRole: Role;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The header "Invite member" button, also when opened from the empty state (it's gone by then). */
  finalFocus: React.RefObject<HTMLButtonElement | null>;
}) {
  const queryClient = useQueryClient();
  const [created, setCreated] = useState<Created | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [removed, setRemoved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [status, setStatus] = useState<CopyStatus | null>(null);
  const copyRef = useRef<HTMLButtonElement>(null);
  const linkRef = useRef<HTMLInputElement>(null);
  const timers = useRef<number[]>([]);
  // A response that lands after the dialog closed is dropped, so a stale link never shows on the next open.
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  }, [open]);

  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: "", role: "MEMBER" } });
  const { errors, isSubmitting } = form.formState;
  const invalidStatus = useInvalidSubmitStatus(errors);
  const role = useWatch({ control: form.control, name: "role" });
  const grantable = grantableRoles(viewerRole);
  const roleItems = grantable.map((r) => ({ value: r, label: roles[r].label }));

  // Link step: focus "Copy link", which reads the warning through aria-describedby.
  useEffect(() => {
    if (created) copyRef.current?.focus();
  }, [created]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const reset = () => {
    timers.current.forEach(clearTimeout);
    setCreated(null);
    setServerError(null);
    setRemoved(false);
    setCopied(false);
    setStatus(null);
    form.reset();
  };

  const onSubmit = async (values: Values) => {
    setServerError(null);
    try {
      const { invitation, url } = await api<{ invitation: { email: string; expiresAt: string }; url: string }>(
        apiPath`/orgs/${orgId}/invitations`,
        { method: "POST", body: JSON.stringify(values) },
      );
      void queryClient.invalidateQueries({ queryKey: ["invitations", orgId] });
      if (!openRef.current) return;
      setCreated({ url: window.location.origin + url, email: invitation.email, expiresAt: invitation.expiresAt });
    } catch (err) {
      if (!openRef.current) return;
      const emailError = isApiError(err, 409, "ALREADY_MEMBER")
        ? `${values.email} is already a member.`
        : isApiError(err, 409, "INVITE_EXISTS")
          ? "There's already a pending invitation for this email. Revoke it first to create a new link."
          : (validationErrors(err, { email: () => invalidEmail })?.[0][1] ?? null);
      if (emailError) {
        form.setError("email", { message: emailError }, { shouldFocus: true });
        // Focus may already be in Email (Enter pressed there), so the error is read through the status region.
        invalidStatus.announce(emailError);
      } else if (isApiError(err, 403, "FORBIDDEN")) {
        const r = roles[values.role];
        setServerError(`Your role doesn't allow inviting ${r.article} ${r.label}. Reload the page to see what you can do.`);
        void queryClient.invalidateQueries({ queryKey: ["org", orgId] });
      } else if (isApiError(err, 404)) {
        setRemoved(true);
        void queryClient.invalidateQueries({ queryKey: ["me"] });
      } else {
        setServerError(errorCopy(err));
      }
    }
  };

  // Clear, then set on the next tick: identical text isn't a change, so a repeat copy wouldn't be announced.
  const announceCopy = (next: CopyStatus) => {
    setStatus(null);
    timers.current.push(window.setTimeout(() => setStatus(next), 100));
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(created!.url);
    } catch {
      // Permission denied or an insecure context (no navigator.clipboard): leave it to the keyboard.
      linkRef.current?.focus();
      linkRef.current?.select();
      announceCopy("failed");
      return;
    }
    announceCopy("copied");
    setCopied(true);
    timers.current.push(window.setTimeout(() => setCopied(false), 2000));
    toast.success("Invitation link copied");
  };

  return (
    <Dialog
      open={open}
      // Locked while "Create link" is in flight (Esc, Cancel, close), like ConfirmDialog.
      onOpenChange={(next) => (next || !isSubmitting) && onOpenChange(next)}
      // A stray click outside must not lose a link that is never shown again.
      disablePointerDismissal={created !== null}
      onOpenChangeComplete={(isOpen) => !isOpen && reset()}
    >
      <DialogContent className="wrap-anywhere sm:max-w-md" finalFocus={finalFocus}>
        {created ? (
          <>
            <DialogHeader>
              <DialogTitle>Invitation link created</DialogTitle>
              <DialogDescription>
                Share it with {created.email}. It works once and expires on{" "}
                <span className="tabular-nums">{formatDateTime(created.expiresAt)}</span>.
              </DialogDescription>
            </DialogHeader>
            {/* Not a live region: "Copy link" takes focus and reads it through aria-describedby. */}
            <Alert id="invite-link-warning" role={undefined}>
              <TriangleAlert aria-hidden="true" />
              <AlertTitle>Copy the link now. For security it won&apos;t be shown again.</AlertTitle>
            </Alert>
            <div className="flex flex-col gap-3">
              <Field>
                <FieldLabel htmlFor="invite-link">Invitation link</FieldLabel>
                <Input
                  id="invite-link"
                  ref={linkRef}
                  readOnly
                  value={created.url}
                  className="font-mono text-sm md:text-sm"
                  onFocus={(e) => e.currentTarget.select()}
                />
              </Field>
              <Button
                ref={copyRef}
                variant="outline"
                className="sm:self-start"
                aria-describedby="invite-link-warning"
                onClick={copy}
              >
                {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                {copied ? "Copied" : "Copy link"}
              </Button>
              {/* Mounted empty with the step: only changes to a live region that already exists are read. */}
              <p role="status" className="flex min-h-5 items-start gap-2 text-sm text-muted-foreground">
                {status === "copied" && (
                  <>
                    <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
                    Invitation link copied
                  </>
                )}
                {status === "failed" &&
                  "Couldn't copy automatically. The link is selected; press Ctrl+C or Cmd+C to copy it."}
              </p>
            </div>
            <DialogFooter>
              <DialogClose render={<Button />}>Done</DialogClose>
            </DialogFooter>
          </>
        ) : (
          <form
            noValidate
            className="contents"
            // Called in the event, not during render: onSubmit reads openRef.
            onSubmit={(e) => form.handleSubmit(onSubmit, invalidStatus.onInvalid)(e)}
          >
            {invalidStatus.status}
            <DialogHeader>
              <DialogTitle>Invite member</DialogTitle>
              <DialogDescription>
                Create a link to share with the person you&apos;re inviting. No email is sent.
              </DialogDescription>
            </DialogHeader>
            <FieldGroup>
              <FormField
                id="invite-email"
                label="Email"
                type="email"
                autoComplete="off"
                maxLength={254}
                error={errors.email?.message}
                {...form.register("email")}
              />
              <Field>
                <FieldLabel htmlFor="invite-role">Role</FieldLabel>
                <Select
                  value={role}
                  items={roleItems}
                  onValueChange={(next) => next && form.setValue("role", next)}
                >
                  <SelectTrigger id="invite-role" aria-describedby="invite-role-help" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {roleItems.map((r) => (
                      <SelectItem key={r.value} value={r.value}>
                        {r.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription id="invite-role-help">{roles[role].description}</FieldDescription>
              </Field>
              {serverError && (
                <Alert variant="destructive">
                  <AlertDescription>{serverError}</AlertDescription>
                </Alert>
              )}
              {removed && (
                <Alert variant="destructive">
                  <AlertDescription>
                    You&apos;re no longer a member of {orgName}. <Link href="/">Go to my dashboard</Link>
                  </AlertDescription>
                </Alert>
              )}
            </FieldGroup>
            <DialogFooter>
              <Button
                variant="outline"
                disabled={isSubmitting}
                focusableWhenDisabled={isSubmitting}
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isSubmitting || removed} focusableWhenDisabled={isSubmitting || removed}>
                {isSubmitting && <Spinner />}
                {isSubmitting ? "Creating link..." : "Create link"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
