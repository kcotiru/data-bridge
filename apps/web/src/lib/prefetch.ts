import { dehydrate, QueryClient, type QueryKey } from "@tanstack/react-query";
import { cookies } from "next/headers";

/** The API's internal origin, the rewrite's own (inlined at build time by next.config `env`, which defaults it). */
const API_URL = process.env.API_URL;

/**
 * Server components only: the first data for a page, fetched with the caller's session cookie and nothing else,
 * as dehydrated state for `HydrationBoundary`. Never cached across users (a fresh QueryClient, `no-store`).
 * Any failure (no session, a 4xx or 5xx, a slow or down API, a bad path) returns null and the page's own
 * client fetch runs as before, so a 401 or 404 still gets its usual screen.
 */
export async function prefetch(queryKey: QueryKey, path: () => string) {
  const session = (await cookies()).get("db_session")?.value;
  if (!session) return null;
  try {
    const res = await fetch(`${API_URL}/api${path()}`, {
      headers: { Cookie: `db_session=${encodeURIComponent(session)}` },
      cache: "no-store",
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return null;
    const client = new QueryClient();
    client.setQueryData(queryKey, await res.json());
    return dehydrate(client);
  } catch {
    return null;
  }
}
