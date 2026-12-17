"use client";

import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import type { DatasetField } from "@/components/datasets/schema";
import type { DateFormat, Transform } from "@/components/imports/use-import";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAfterRender } from "@/components/use-after-render";
import { useAnnouncer } from "@/components/use-announcer";
import { fieldTypes, formatCount } from "@/lib/field-types";
import { dateFormatItems, MAX_TRANSFORMS, transforms, transformTypes, type TransformType, typeHint } from "./transforms";

const iconButton = "size-11 md:size-8";

/**
 * Brief section 1, transforms dialog. Mounted only while open, with a local draft: Apply writes it to the
 * row, Cancel and Esc drop it. Reorders with buttons (no drag); focus follows the field editor's move rule.
 */
export function TransformsDialog({ field, column, chain, onApply, onClose }: {
  field: DatasetField;
  column: string | null;
  chain: Transform[];
  onApply: (chain: Transform[]) => void;
  onClose: () => void;
}) {
  const base = useId();
  const nextId = useRef(chain.length);
  const [items, setItems] = useState(() => chain.map((t, id) => ({ id, t })));
  const status = useAnnouncer();
  const afterRender = useAfterRender();
  const addRef = useRef<HTMLButtonElement>(null);
  const total = items.length;
  const full = total >= MAX_TRANSFORMS;
  const hint = typeHint(field.type, items.map((i) => i.t));
  const typeLabel = fieldTypes[field.type].label;
  const focus = (id: string) => afterRender(() => document.getElementById(id)?.focus());

  const move = (from: number, to: number) => {
    const item = items[from];
    const next = [...items];
    [next[from], next[to]] = [next[to], next[from]];
    setItems(next);
    const dir = to < from ? "up" : "down";
    const atEnd = to === 0 || to === total - 1;
    focus(`${base}-${item.id}-${atEnd ? (dir === "up" ? "down" : "up") : dir}`);
    status.announce(`${transforms[item.t.type].label} moved to position ${formatCount(to + 1)} of ${formatCount(total)}.`);
  };
  const remove = (index: number) => {
    const next = items.filter((_, i) => i !== index);
    setItems(next);
    // The next item's Remove, else the previous one's, else Add transform.
    const target = next[Math.min(index, next.length - 1)];
    if (target) focus(`${base}-${target.id}-remove`);
    else afterRender(() => addRef.current?.focus());
    status.announce(`${transforms[items[index].t.type].label} removed.`);
  };
  const add = (type: TransformType) => {
    const id = nextId.current++;
    const t: Transform = type === "PARSE_DATE" ? { type, format: "YYYY-MM-DD" } : { type };
    setItems([...items, { id, t }]);
    focus(`${base}-${id}-${type === "PARSE_DATE" ? "format" : "remove"}`);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="wrap-anywhere sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Transforms for {field.label}</DialogTitle>
          <DialogDescription>
            {column === null ? (
              <>Applied in order to the column&apos;s value, once one is picked, before it&apos;s checked as {typeLabel}.</>
            ) : (
              <>
                Applied in order to the <span className="font-mono">{column}</span> value before it&apos;s checked as {typeLabel}.
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        {status.region}
        {total === 0 ? (
          <p className="text-sm text-muted-foreground">No transforms. The value is checked as it is in the file.</p>
        ) : (
          <ol aria-label="Transforms" className="flex flex-col gap-3">
            {items.map(({ id, t }, i) => {
              const { label, help } = transforms[t.type];
              return (
                <li key={id} className="flex gap-3">
                  <span aria-hidden="true" className="w-4 shrink-0 pt-1.5 text-sm tabular-nums md:pt-1">
                    {i + 1}
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex items-start justify-between gap-2">
                      <span className="pt-1.5 text-sm font-medium md:pt-1">{label}</span>
                      <div className="flex shrink-0 gap-1">
                        <Button
                          id={`${base}-${id}-up`}
                          variant="ghost"
                          size="icon"
                          className={iconButton}
                          aria-label={`Move ${label} up`}
                          disabled={i === 0}
                          onClick={() => move(i, i - 1)}
                        >
                          <ArrowUp aria-hidden="true" />
                        </Button>
                        <Button
                          id={`${base}-${id}-down`}
                          variant="ghost"
                          size="icon"
                          className={iconButton}
                          aria-label={`Move ${label} down`}
                          disabled={i === total - 1}
                          onClick={() => move(i, i + 1)}
                        >
                          <ArrowDown aria-hidden="true" />
                        </Button>
                        <Button
                          id={`${base}-${id}-remove`}
                          variant="ghost"
                          size="icon"
                          className={iconButton}
                          aria-label={`Remove ${label}`}
                          onClick={() => remove(i)}
                        >
                          <X aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                    <p className="text-sm text-muted-foreground">{help}</p>
                    {t.type === "PARSE_DATE" && (
                      <div className="flex flex-col gap-2 pt-1">
                        <Label htmlFor={`${base}-${id}-format`}>Date format in the file</Label>
                        <Select
                          items={dateFormatItems}
                          value={t.format}
                          onValueChange={(format: DateFormat | null) =>
                            format && setItems(items.map((it) => (it.id === id ? { id, t: { type: "PARSE_DATE", format } } : it)))
                          }
                        >
                          <SelectTrigger id={`${base}-${id}-format`} className="h-11 w-full md:h-8">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {dateFormatItems.map((f) => (
                              <SelectItem key={f.value} value={f.value}>
                                {f.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        <div className="flex flex-col items-start gap-2">
          {full ? (
            <Button ref={addRef} variant="outline" className="h-11 md:h-8" disabled focusableWhenDisabled aria-describedby={`${base}-full`}>
              <Plus aria-hidden="true" />
              Add transform
            </Button>
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button ref={addRef} variant="outline" className="h-11 md:h-8" />}>
                <Plus aria-hidden="true" />
                Add transform
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-72">
                {transformTypes.map((type) => (
                  <DropdownMenuItem key={type} onClick={() => add(type)} className="flex-col items-start gap-0.5">
                    <span className="font-medium">{transforms[type].label}</span>
                    <span className="text-muted-foreground">{transforms[type].help}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {full && (
            <p id={`${base}-full`} className="text-sm text-muted-foreground">
              A field can have up to 10 transforms.
            </p>
          )}
          {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" className="h-11 md:h-8" onClick={onClose}>
            Cancel
          </Button>
          <Button
            className="h-11 md:h-8"
            onClick={() => {
              onApply(items.map((i) => i.t));
              onClose();
            }}
          >
            Apply
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
