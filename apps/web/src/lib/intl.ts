import { useSyncExternalStore } from "react";

// Pages that render server data into the HTML (import detail) can't know the browser's locale or
// time zone on the server. So the server and the browser's hydration pass both format in en-US and UTC (the
// HTML matches, no hydration error), and the first render after hydration switches to the browser's own.
// ponytail: until hydration a time shows in UTC; send the zone in a cookie if that flash matters.
let browser = false;

/** Switches every formatter to the browser's locale and zone once `hydrated` is true. Never on the server. */
export function browserFormat(hydrated: boolean): boolean {
  if (hydrated) browser = true;
  return hydrated;
}

const subscribe = () => () => {};
/** False during the server render and the hydration pass, then true (one re-render). Formats follow it. */
export const useBrowserFormat = () => browserFormat(useSyncExternalStore(subscribe, () => true, () => false));

/** A lazily built Intl formatter that follows the switch. `make` gets undefined for the browser's own. */
export function formatter<T>(make: (locale?: string, timeZone?: string) => T): () => T {
  let fixed: T | undefined;
  let own: T | undefined;
  return () => (browser ? (own ??= make()) : (fixed ??= make("en-US", "UTC")));
}
