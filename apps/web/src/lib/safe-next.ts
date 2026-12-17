const BASE = "http://same.origin";

function isLocalPath(value: string) {
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return false;
  // The URL parser strips tabs and newlines, reads backslashes as slashes and resolves dot segments,
  // so check where it lands: `/.//host` keeps the origin but its pathname `//host` is protocol-relative.
  const url = new URL(value, BASE);
  return url.origin === BASE && !url.pathname.startsWith("//");
}

/** Open-redirect guard for `?next=`: a same-origin relative path, or null (caller uses its default). */
export function safeNext(value: string | null | undefined): string | null {
  if (!value) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return null;
  }
  // Checked once more after decoding, so a later decode (by a router or server) can't turn it into `//host`.
  return isLocalPath(value) && isLocalPath(decoded) ? value : null;
}
