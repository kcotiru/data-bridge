"use client";

import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { memo, useCallback, useDeferredValue, useId, useMemo, useRef } from "react";
import { Controller, useFieldArray, useFormState, type UseFormReturn, useWatch } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { countOf, fieldTypeItems, fieldTypes, followKey, formatCount } from "@/lib/field-types";
import { cn } from "@/lib/utils";
import { useAfterRender } from "@/components/use-after-render";
import { CardHeading } from "./dataset-form";
import { addFieldState, blankRow, type DatasetFormValues, type Lock, rowControls } from "./schema";

const controlLabel = "xl:sr-only";
const iconButton = "size-11 md:size-8";

/** A locked property as full-contrast text (never a dimmed disabled control), labelled like the input it replaces. */
function TextCell({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-2 xl:gap-0", className)}>
      <span className="block text-sm font-medium xl:sr-only">{label}</span>
      <span className="text-sm wrap-anywhere xl:flex xl:min-h-8 xl:items-center">{children}</span>
    </div>
  );
}

function Flag({ form, name, label, value, editable }: {
  form: UseFormReturn<DatasetFormValues>;
  name: `fields.${number}.required` | `fields.${number}.unique`;
  label: string;
  /** The draft value, shown as text while the flag is locked. */
  value: boolean;
  editable: boolean;
}) {
  if (!editable) {
    return (
      <TextCell label={label} className="xl:w-20 xl:shrink-0 xl:items-center">
        {value ? "Yes" : "No"}
      </TextCell>
    );
  }
  return (
    <Controller
      control={form.control}
      name={name}
      render={({ field }) => (
        // A 44 px tall label row below md, so the whole row is the touch target.
        <label className="flex h-11 items-center gap-2 text-sm md:h-8 xl:w-20 xl:shrink-0 xl:justify-center">
          <Checkbox checked={field.value} onCheckedChange={(checked) => field.onChange(checked === true)} onBlur={field.onBlur} />
          <span className={controlLabel}>{label}</span>
        </label>
      )}
    />
  );
}

type RowProps = {
  form: UseFormReturn<DatasetFormValues>;
  index: number;
  /** useFieldArray's id: stable across moves, so ids and focus targets follow the row. */
  rowId: string;
  last: boolean;
  lock: Lock;
  keyHelpId: string;
  /** Rows (by useFieldArray id) whose key the user typed; emptying the key hands it back to the label. */
  manualKeys: React.RefObject<Set<string>>;
  onMove: (from: number, to: number, rowId: string, name: string) => void;
  onRemove: (index: number) => void;
};

/**
 * One field row. Memoized and subscribed to its own six values and two errors only, so a keystroke
 * re-renders this row and not the other 99 (perf review: 100 rows per keystroke cost 200 to 500 ms
 * at 4x CPU). Every prop is stable unless this row moves, so the list re-rendering costs nothing here.
 */
const FieldRow = memo(function FieldRow({ form, index: i, rowId, last, lock, keyHelpId, manualKeys, onMove, onRemove }: RowProps) {
  const { control, register, setValue, trigger } = form;
  // `exact`: a plain "fields.5" would also match fields.50 to fields.59.
  const names = useMemo(
    () =>
      [
        `fields.${i}.fieldId`,
        `fields.${i}.label`,
        `fields.${i}.key`,
        `fields.${i}.type`,
        `fields.${i}.required`,
        `fields.${i}.unique`,
      ] as const,
    [i],
  );
  const [fieldId, label, key, type, required, unique] = useWatch({ control, name: names, exact: true });
  const errorNames = useMemo(() => [`fields.${i}.label`, `fields.${i}.key`] as const, [i]);
  const { errors } = useFormState({ control, name: errorNames, exact: true });
  const saved = fieldId !== null;
  const controls = rowControls(lock, saved);
  const rowErrors = errors.fields?.[i];
  const display = label.trim() || `field ${i + 1}`;
  const moveName = label.trim() || `Field ${i + 1}`;
  const ids = { pos: `${rowId}-pos`, label: `${rowId}-label`, key: `${rowId}-key`, type: `${rowId}-type` };
  const labelError = rowErrors?.label?.message;
  const keyError = rowErrors?.key?.message;
  const labelField = register(`fields.${i}.label`);
  const keyField = register(`fields.${i}.key`);
  // Duplicate-key errors live on every row that shares the key, so revalidate them all once errors show.
  const revalidate = () => form.formState.isSubmitted && void trigger("fields");

  return (
    <li>
      <div
        role="group"
        aria-labelledby={ids.pos}
        className="flex flex-col gap-3 rounded-lg border p-3 xl:flex-row xl:items-start xl:rounded-none xl:border-0 xl:px-3 xl:py-2"
      >
        <span id={ids.pos} className="text-sm font-medium tabular-nums xl:flex xl:h-8 xl:w-8 xl:shrink-0 xl:items-center xl:font-normal">
          <span className="xl:sr-only">Field </span>
          {formatCount(i + 1)}
        </span>
        <div className="grid gap-3 sm:grid-cols-2 xl:contents">
          <div className="flex min-w-0 flex-col gap-2 xl:flex-1">
            <Label htmlFor={ids.label} className={controlLabel}>
              Label
            </Label>
            <Input
              id={ids.label}
              maxLength={100}
              autoComplete="off"
              aria-invalid={labelError ? true : undefined}
              aria-describedby={labelError ? `${ids.label}-error` : undefined}
              {...labelField}
              onChange={(e) => {
                void labelField.onChange(e);
                const next = controls.key && followKey({ fieldId, manual: manualKeys.current.has(rowId) }, e.target.value);
                if (typeof next === "string") {
                  setValue(`fields.${i}.key`, next);
                  revalidate();
                }
              }}
            />
            {labelError && (
              <FieldError id={`${ids.label}-error`} role={undefined}>
                {labelError}
              </FieldError>
            )}
          </div>
          {controls.key ? (
            <div className="flex min-w-0 flex-col gap-2 xl:flex-1">
              <Label htmlFor={ids.key} className={controlLabel}>
                Key
              </Label>
              <Input
                id={ids.key}
                maxLength={63}
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={keyError ? true : undefined}
                aria-describedby={keyError ? `${ids.key}-error` : keyHelpId}
                {...keyField}
                onChange={(e) => {
                  void keyField.onChange(e);
                  if (e.target.value) manualKeys.current.add(rowId);
                  else manualKeys.current.delete(rowId);
                  revalidate();
                }}
              />
              {keyError && (
                <FieldError id={`${ids.key}-error`} role={undefined}>
                  {keyError}
                </FieldError>
              )}
            </div>
          ) : (
            <TextCell label="Key" className="min-w-0 xl:flex-1">
              {key}
            </TextCell>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:contents">
          {controls.type ? (
            <Controller
              control={control}
              name={`fields.${i}.type`}
              render={({ field }) => (
                <div className="flex flex-col gap-2 xl:w-36 xl:shrink-0">
                  <Label htmlFor={ids.type} className={controlLabel}>
                    Type
                  </Label>
                  <Select items={fieldTypeItems} value={field.value} onValueChange={(t) => t && field.onChange(t)}>
                    <SelectTrigger id={ids.type} ref={field.ref} onBlur={field.onBlur} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {fieldTypeItems.map((t) => (
                        <SelectItem key={t.value} value={t.value}>
                          {t.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            />
          ) : (
            <TextCell label="Type" className="xl:w-36 xl:shrink-0">
              {fieldTypes[type].label}
            </TextCell>
          )}
          <div className={cn("flex gap-6 sm:flex-col xl:contents", controls.flags ? "sm:gap-0" : "sm:gap-2")}>
            <Flag form={form} name={`fields.${i}.required`} label="Required" value={required} editable={controls.flags} />
            <Flag form={form} name={`fields.${i}.unique`} label="Unique" value={unique} editable={controls.flags} />
          </div>
        </div>
        <div className="flex justify-end gap-2 xl:w-28 xl:shrink-0 xl:gap-1">
          <Button
            id={`${rowId}-up`}
            type="button"
            variant="ghost"
            size="icon"
            className={iconButton}
            aria-label={`Move ${display} up`}
            disabled={i === 0}
            onClick={() => onMove(i, i - 1, rowId, moveName)}
          >
            <ArrowUp aria-hidden="true" />
          </Button>
          <Button
            id={`${rowId}-down`}
            type="button"
            variant="ghost"
            size="icon"
            className={iconButton}
            aria-label={`Move ${display} down`}
            disabled={last}
            onClick={() => onMove(i, i + 1, rowId, moveName)}
          >
            <ArrowDown aria-hidden="true" />
          </Button>
          {/* A locked saved field has no Remove; the fixed-width cell keeps the columns aligned. */}
          {controls.remove ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={iconButton}
              aria-label={`Remove ${display}`}
              onClick={() => onRemove(i)}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          ) : (
            <span className="hidden size-8 xl:block" />
          )}
        </div>
      </div>
    </li>
  );
});

/**
 * The field rows shared by the create page and the Schema tab (brief section 3): add, reorder by
 * buttons (no drag), remove, and the lock matrix. `announce` is the page's polite status region.
 * Watches no values itself: only array operations and list-level errors re-render it.
 */
export function FieldEditor({ form, lock, announce, addRef }: {
  form: UseFormReturn<DatasetFormValues>;
  lock: Lock;
  announce: (message: string) => void;
  addRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const id = useId();
  const { control } = form;
  const { errors } = useFormState({ control, name: "fields", exact: true });
  const { fields: rows, append, remove, swap } = useFieldArray({ control, name: "fields" });
  const manualKeys = useRef(new Set<string>());
  const afterRender = useAfterRender();
  // The first paint shows the first rows; the rest mount in a background, time-sliced render (false, then
  // true). 100 rows in the page's first commit was a 2 s long task at 4x CPU that held back LCP. Later
  // renders don't lag, so add, move and remove focus as before.
  // ponytail: a fixed 20 fills a 1440px-tall screen at xl, so the text and buttons below the list start
  // below the fold and don't shift when the rest arrive. Measure the viewport if taller screens matter.
  const rowsReady = useDeferredValue(true, false);
  const shown = rowsReady ? rows : rows.slice(0, 20);

  const total = rows.length;
  const add = addFieldState(lock, total);
  const listError = errors.fields?.root?.message ?? errors.fields?.message;
  const keyHelpId = `${id}-key-help`;
  const addHelpId = `${id}-add-help`;
  const listErrorId = `${id}-list-error`;

  // Stable, so the memoized rows don't re-render when the list does. The count is read when called.
  const onMove = useCallback(
    (from: number, to: number, rowId: string, name: string) => {
      const count = form.getValues("fields").length;
      swap(from, to);
      // Focus the same button in the moved row, or its other move button once it reaches an end.
      const dir = to < from ? "up" : "down";
      const atEnd = to === 0 || to === count - 1;
      afterRender(() => document.getElementById(`${rowId}-${atEnd ? (dir === "up" ? "down" : "up") : dir}`)?.focus());
      announce(`${name} moved to position ${formatCount(to + 1)} of ${formatCount(count)}.`);
    },
    [form, swap, afterRender, announce],
  );

  const onRemove = useCallback(
    (index: number) => {
      const left = form.getValues("fields").length - 1;
      remove(index);
      // The next row's Label, else the previous row's, else Add field.
      afterRender(() => (left === 0 ? addRef.current?.focus() : form.setFocus(`fields.${Math.min(index, left - 1)}.label`)));
      announce(`Field removed. ${countOf(left, "field")}.`);
    },
    [form, remove, afterRender, announce, addRef],
  );

  return (
    <Card role="region" aria-labelledby="fields-title">
      <CardHeader>
        <CardHeading id="fields-title">Fields</CardHeading>
        <CardDescription>Rows are checked against these fields, in this order.</CardDescription>
        {listError && (
          <FieldError id={listErrorId} role={undefined}>
            {listError}
          </FieldError>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {total > 0 && (
          <div className="xl:rounded-lg xl:border">
            {/* Screen readers hear each control's own (sr-only) label instead. */}
            <div aria-hidden="true" className="hidden gap-3 border-b px-3 py-2 text-sm font-medium xl:flex">
              <span className="w-8 shrink-0">#</span>
              <span className="min-w-0 flex-1">Label</span>
              <span className="min-w-0 flex-1">Key</span>
              <span className="w-36 shrink-0">Type</span>
              <span className="w-20 shrink-0 text-center">Required</span>
              <span className="w-20 shrink-0 text-center">Unique</span>
              <span className="w-28 shrink-0" />
            </div>
            <ol aria-label="Fields" className="flex flex-col gap-3 xl:gap-0 xl:divide-y">
              {shown.map((row, i) => (
                <FieldRow
                  key={row.id}
                  form={form}
                  index={i}
                  rowId={row.id}
                  last={i === total - 1}
                  lock={lock}
                  keyHelpId={keyHelpId}
                  manualKeys={manualKeys}
                  onMove={onMove}
                  onRemove={onRemove}
                />
              ))}
            </ol>
          </div>
        )}
        <p id={keyHelpId} className="text-sm text-muted-foreground">
          The key is the field&apos;s permanent name in stored records. Lowercase letters, numbers and underscores, starting with
          a letter. It&apos;s filled in from the label.
        </p>
        <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:gap-3">
          <Button
            ref={addRef}
            type="button"
            variant="outline"
            className="h-11 md:h-8"
            disabled={add.disabled}
            aria-describedby={[listError && listErrorId, add.help && addHelpId].filter(Boolean).join(" ") || undefined}
            onClick={() => append(blankRow(), { focusName: `fields.${total}.label` })}
          >
            <Plus aria-hidden="true" />
            Add field
          </Button>
          {add.help && (
            <p id={addHelpId} className="text-sm text-muted-foreground">
              {add.help}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
