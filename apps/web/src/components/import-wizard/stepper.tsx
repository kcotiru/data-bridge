import { Check } from "lucide-react";
import { Fragment } from "react";
import { cn } from "@/lib/utils";
import { type Step, STEPS } from "./logic";

/**
 * Design-system section 12 with the brief's settings: horizontal once the wizard column is 56 rem
 * (`@4xl/wizard`, design-system section 15). Narrower, the list stays for screen readers (sr-only) and the
 * step's section shows "Step n of 6" instead. Not links: the draft's status decides the step.
 * `current` null: the draft is still loading.
 */
export function Stepper({ current }: { current: Step | null }) {
  return (
    <ol aria-label="Import steps" className="sr-only @4xl/wizard:not-sr-only @4xl/wizard:flex @4xl/wizard:items-center @4xl/wizard:gap-3">
      {STEPS.map((label, i) => {
        const n = (i + 1) as Step;
        const done = current !== null && n < current;
        const now = n === current;
        return (
          <Fragment key={label}>
            {i > 0 && <li aria-hidden="true" className="h-px w-6 bg-border" />}
            <li aria-current={now ? "step" : undefined} className={cn("flex items-center gap-2 text-sm", !done && !now && "text-muted-foreground")}>
              <span
                aria-hidden="true"
                className={cn(
                  "flex size-6 shrink-0 items-center justify-center rounded-full border tabular-nums",
                  now && "border-primary bg-primary text-primary-foreground",
                )}
              >
                {done ? <Check className="size-3.5" /> : n}
              </span>
              <span className={cn("whitespace-nowrap", now && "font-medium")}>
                {label}
                {done && <span className="sr-only"> (done)</span>}
              </span>
            </li>
          </Fragment>
        );
      })}
    </ol>
  );
}
