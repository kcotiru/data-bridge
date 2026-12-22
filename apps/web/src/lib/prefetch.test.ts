import { afterEach, describe, expect, it, vi } from "vitest";

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined) }),
}));
vi.stubEnv("API_URL", "http://api.internal:4000");
const { prefetch } = await import("./prefetch");

afterEach(() => {
  jar.clear();
  vi.unstubAllGlobals();
});

describe("prefetch", () => {
  it("forwards only the session cookie to the API origin, uncached, and returns the data as dehydrated state", async () => {
    jar.set("db_session", "tok+en");
    jar.set("sidebar_state", "true");
    const fetch = vi.fn(async () => Response.json({ id: "i1" }));
    vi.stubGlobal("fetch", fetch);

    const state = await prefetch(["import", "o1", "i1"], () => "/orgs/o1/imports/i1");

    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://api.internal:4000/api/orgs/o1/imports/i1");
    expect(init.cache).toBe("no-store");
    expect(init.headers).toEqual({ Cookie: "db_session=tok%2Ben" });
    expect(state?.queries.map((q) => [q.queryKey, q.state.data])).toEqual([[["import", "o1", "i1"], { id: "i1" }]]);
  });

  it.each<[string, () => Promise<Response>]>([
    ["a 404", async () => Response.json({}, { status: 404 })],
    ["a 500", async () => Response.json({}, { status: 500 })],
    ["a network error", async () => Promise.reject(new TypeError("fetch failed"))],
  ])("returns null on %s, so the page fetches in the browser", async (_, respond) => {
    jar.set("db_session", "t");
    vi.stubGlobal("fetch", vi.fn(respond));
    expect(await prefetch(["k"], () => "/x")).toBeNull();
  });

  it("returns null without calling the API when there is no session or the path is invalid", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await prefetch(["k"], () => "/x")).toBeNull();
    jar.set("db_session", "t");
    expect(
      await prefetch(["k"], () => {
        throw new Error("Invalid path segment");
      }),
    ).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});
