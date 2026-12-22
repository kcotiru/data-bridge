import { QueryClient } from "@tanstack/react-query";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * Builds an API path from route params: `apiPath\`/orgs/${orgId}\``. Every value is encoded as one
 * segment, so a param like `../../auth/me` can't rewrite the request. Empty and dot segments would
 * still be resolved away by the URL parser, so they fail as a 404 (the screen shows its not-found state).
 */
export function apiPath(strings: TemplateStringsArray, ...values: string[]): string {
  return strings.reduce((out, part, i) => {
    const value = values[i - 1];
    if (value === "" || value === "." || value === "..") throw new ApiError(404, "NOT_FOUND", "Invalid path segment");
    return out + encodeURIComponent(value) + part;
  });
}

type ApiInit = RequestInit & {
  /** Default true. Pages that render the logged-out state themselves (invite, `/`, login) turn it off. */
  redirectOn401?: boolean;
  /** Skip the rewrite and call the API origin itself (CORS). Only the upload: Next caps the bodies it proxies. */
  direct?: boolean;
};

/** Inlined at build time, so set it before `next build`. Must be same-site with the web app (the session cookie is Lax). */
const API_ORIGIN = process.env.NEXT_PUBLIC_API_ORIGIN || "http://localhost:4000";

/** Calls the API through the Next `/api` rewrite. String bodies are sent as JSON. 204 resolves to undefined. */
export async function api<T>(path: string, init: ApiInit = {}): Promise<T> {
  const { redirectOn401 = true, direct = false, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (typeof rest.body === "string" && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");

  let res: Response;
  try {
    const url = `${direct ? API_ORIGIN : ""}/api${path}`;
    res = await fetch(url, { ...rest, headers, credentials: direct ? "include" : "same-origin" });
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "Network request failed");
  }

  if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;

  const body = (await res.json().catch(() => ({}))) as { code?: string; message?: string; details?: unknown };
  const err = new ApiError(res.status, body.code ?? "ERROR", body.message ?? res.statusText, body.details);
  if (res.status === 401 && redirectOn401) {
    const { pathname, search } = window.location;
    // A full load on purpose: api() runs outside React (no router), and it drops the expired session's cache.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(`/login?next=${encodeURIComponent(pathname + search)}`);
  }
  throw err;
}

/**
 * Maps a 400 VALIDATION_FAILED's `details.issues` to [field, message] pairs using the screen's own copy,
 * keyed by the zod issue code. Null when it isn't one, or when any path is unknown (the screen shows its Alert).
 */
export function validationErrors<F extends string>(
  err: unknown,
  copy: Record<F, (code: string) => string>,
): [F, string][] | null {
  if (!isApiError(err, 400, "VALIDATION_FAILED")) return null;
  const issues = ((err as ApiError).details as { issues?: unknown } | null | undefined)?.issues;
  if (!Array.isArray(issues)) return null;
  const out: [F, string][] = [];
  for (const issue of issues as { path?: string; code?: string }[]) {
    const field = issue.path?.split(".")[0];
    if (typeof field !== "string" || !Object.hasOwn(copy, field)) return null;
    out.push([field as F, copy[field as F](issue.code ?? "")]);
  }
  return out.length > 0 ? out : null;
}

export const NETWORK_COPY = "Couldn't reach the server. Check your connection and try again.";
const REQUEST_COPY = "Something went wrong. Reload the page and try again.";

/** Generic copy (brief section 0) for errors a screen doesn't handle itself. */
export function errorCopy(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 429) return "Too many attempts. Wait a minute and try again.";
    if (err.status === 403 && err.code === "FORBIDDEN") return "Your role doesn't allow this. Reload the page to see what you can do.";
    // Not in the brief's table: an unmapped 4xx reached the server, so the network copy would be wrong.
    if (err.status >= 400 && err.status < 500) return REQUEST_COPY;
  }
  return NETWORK_COPY;
}

export const isApiError = (err: unknown, status: number, code?: string) =>
  err instanceof ApiError && err.status === status && (code === undefined || err.code === code);

// 4xx answers are final (401, 404, 403); only network failures and 5xx are retried.
const retry = (count: number, err: unknown) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2;

/**
 * networkMode "always": offline, a call fails fast with ApiError(0, NETWORK_ERROR) and the screen
 * shows its network alert. The default ("online") pauses it instead, so buttons hang and a paused
 * Accept or logout would fire by itself on reconnect.
 */
export function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry, staleTime: 30_000, refetchOnWindowFocus: false, networkMode: "always" },
      mutations: { networkMode: "always" },
    },
  });
}
