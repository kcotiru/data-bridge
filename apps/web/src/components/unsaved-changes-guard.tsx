"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";

/**
 * Brief section 0, unsaved changes. While dirty: the browser's own prompt on reload or close, and a
 * capture-phase click listener that stops every same-origin link (sidebar, breadcrumb, Profile, the lock
 * banner) and asks first. `request(href)` opens the same dialog for Cancel; `request()` for Discard changes;
 * `guardAction` for the menu actions that aren't links (org switcher, Log out).
 * Browser Back isn't guarded: Next 16.5's App Router has no navigation-blocking API, and its own popstate
 * listener restores the previous page as the (uncancelable) event fires. Reload and close still prompt.
 */
// ponytail: one module-level slot, since a page mounts one guarded form at a time; a context if two ever coexist.
let ask: ((action: () => void) => void) | null = null;

/** Runs `action` now, or once the user confirms discarding the open form's unsaved changes. */
export function guardAction(action: () => void) {
  if (ask) ask(action);
  else action();
}

export function useUnsavedChangesGuard(
  dirty: boolean,
  { description, onDiscard, discardFocus }: {
    description: string;
    onDiscard: () => void;
    /** Where focus goes after a `request()` (the Discard button, which the dialog leaves disabled). A link or `request(href)` gets focus back by default. */
    discardFocus?: React.ComponentProps<typeof ConfirmDialog>["finalFocus"];
  },
) {
  const router = useRouter();
  // `href` outlives `open`, so the closing dialog still knows who asked.
  const [pending, setPending] = useState<{ open: boolean; href: string | null; action?: () => void }>({ open: false, href: null });

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    const onClick = (e: MouseEvent) => {
      // Modifier and middle clicks open a new tab: nothing is lost.
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!(a instanceof HTMLAnchorElement) || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const url = new URL(a.href);
      if (url.origin !== window.location.origin) return;
      // An in-page anchor (the skip link) isn't a navigation.
      if (url.pathname === window.location.pathname && url.search === window.location.search && url.hash) return;
      e.preventDefault();
      setPending({ open: true, href: url.pathname + url.search + url.hash });
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    const mine = (action: () => void) => setPending({ open: true, href: null, action });
    ask = mine;
    return () => {
      if (ask === mine) ask = null;
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty]);

  const dialog = (
    <ConfirmDialog
      open={pending.open}
      onOpenChange={(open) => !open && setPending((p) => ({ ...p, open: false }))}
      title="Discard unsaved changes?"
      description={description}
      cancelLabel="Keep editing"
      confirmLabel="Discard changes"
      finalFocus={pending.href === null && !pending.action ? discardFocus : undefined}
      onConfirm={() => {
        setPending((p) => ({ ...p, open: false }));
        onDiscard();
        if (pending.href) router.push(pending.href);
        else pending.action?.();
      }}
    />
  );
  return { request: (href: string | null = null) => setPending({ open: true, href }), dialog };
}
