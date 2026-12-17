import { useState } from "react";
import type { FieldErrors, FieldValues } from "react-hook-form";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

type Props = React.ComponentProps<typeof Input> & {
  id: string;
  label: string;
  error?: React.ReactNode;
  help?: React.ReactNode;
  /** Decorative icon at the end of the input (the locked email's Lock). */
  trailing?: React.ReactNode;
};

/**
 * Label, input, help and error, wired with aria-invalid and aria-describedby. While an error shows,
 * only the error describes the input, so the two aren't read together. Errors are not live regions:
 * on submit react-hook-form focuses the first invalid field, which reads its error (design system:
 * "Focus the first invalid field on submit"), so several errors don't interrupt each other.
 */
export function FormField({ id, label, error, help, trailing, className, ...input }: Props) {
  const helpId = help ? `${id}-help` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="relative">
        <Input
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={errorId ?? helpId}
          className={cn(trailing && "pr-8", className)}
          {...input}
        />
        {trailing && (
          <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground [&_svg]:size-4">
            {trailing}
          </span>
        )}
      </div>
      {help && <FieldDescription id={helpId}>{help}</FieldDescription>}
      {error && (
        <FieldError id={errorId} role={undefined}>
          {error}
        </FieldError>
      )}
    </Field>
  );
}

/**
 * Field errors aren't live regions, and react-hook-form only moves focus to the first invalid field:
 * if that field already has focus (Enter pressed in it), nothing is read. Pass `onInvalid` as
 * handleSubmit's second argument and render `status` once in the form: each invalid submit reads the
 * first error. The span is keyed per submit, so the same message is read again. Pass the form's
 * `errors` so the text empties once they clear, and browse mode never reads a stale message.
 * Server field errors have the same problem: call `announce(message)` next to the `setError` for them.
 */
export function useInvalidSubmitStatus<T extends FieldValues>(errors: FieldErrors<T>) {
  const [announcement, setAnnouncement] = useState({ text: "", count: 0 });
  const announce = (text: string) => setAnnouncement((a) => ({ text, count: a.count + 1 }));
  const onInvalid = (errors: FieldErrors<T>) => {
    const first = Object.values(errors).find((e) => typeof e?.message === "string")?.message;
    announce(typeof first === "string" ? first : "");
  };
  const status = (
    <div role="status" className="sr-only">
      <span key={announcement.count}>{Object.keys(errors).length > 0 ? announcement.text : ""}</span>
    </div>
  );
  return { onInvalid, announce, status };
}

/** A field's label over a skeleton, while the value it needs is loading. */
export function FieldSkeleton({ label, className = "h-8 w-full" }: { label: string; className?: string }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium">{label}</span>
      <Skeleton className={className} />
    </div>
  );
}
