import { MutationObserver, onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, apiPath, errorCopy, makeQueryClient, NETWORK_COPY, validationErrors } from "./api";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("api", () => {
  const assign = vi.fn();
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { location: { pathname: "/orgs/o1/imports", search: "?page=2", assign } });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it("prefixes /api, sends JSON and returns the parsed body", async () => {
    fetchMock.mockResolvedValue(json(200, { id: "o1" }));
    await expect(api("/orgs/o1", { method: "PATCH", body: JSON.stringify({ name: "A" }) })).resolves.toEqual({ id: "o1" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/orgs/o1");
    expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");
  });

  it("direct calls go straight to the API origin with the session cookie and no added headers", async () => {
    fetchMock.mockResolvedValue(json(413, { statusCode: 413, code: "FILE_TOO_LARGE", message: "big" }));
    const body = new FormData();
    await expect(api("/orgs/o1/imports", { method: "POST", body, direct: true })).rejects.toMatchObject({ status: 413, code: "FILE_TOO_LARGE" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://localhost:4000/api/orgs/o1/imports");
    expect(init.credentials).toBe("include");
    expect([...new Headers(init.headers).keys()]).toEqual([]);
  });

  it("returns undefined for 204", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(api("/auth/logout", { method: "POST" })).resolves.toBeUndefined();
  });

  it("throws ApiError with the API's status, code, message and details", async () => {
    fetchMock.mockResolvedValue(json(409, { statusCode: 409, code: "EMAIL_TAKEN", message: "taken", details: [1] }));
    const err = await api("/auth/register").catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, code: "EMAIL_TAKEN", message: "taken", details: [1] });
    expect(assign).not.toHaveBeenCalled();
  });

  it("turns a network failure into ApiError status 0", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(api("/auth/me")).rejects.toMatchObject({ status: 0, code: "NETWORK_ERROR" });
  });

  it("on 401 redirects to /login with the current path as next", async () => {
    fetchMock.mockResolvedValue(json(401, { statusCode: 401, code: "UNAUTHENTICATED", message: "x" }));
    await expect(api("/auth/me")).rejects.toMatchObject({ status: 401 });
    expect(assign).toHaveBeenCalledWith("/login?next=%2Forgs%2Fo1%2Fimports%3Fpage%3D2");
  });

  it("does not redirect on 401 when redirectOn401 is false", async () => {
    fetchMock.mockResolvedValue(json(401, { statusCode: 401, code: "UNAUTHENTICATED", message: "x" }));
    await expect(api("/auth/me", { redirectOn401: false })).rejects.toMatchObject({ status: 401 });
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("validationErrors", () => {
  const copy = { name: (code: string) => (code === "too_big" ? "Too long." : "Enter your name.") };
  const failed = (details: unknown) => new ApiError(400, "VALIDATION_FAILED", "x", details);

  const issue = (path: string, code = "x") => ({ path, message: "m", code });

  it("maps each issue's first path segment to the screen's copy", () => {
    expect(validationErrors(failed({ issues: [issue("name", "too_big")] }), copy)).toEqual([["name", "Too long."]]);
  });
  it("is null when any path is unknown, so the screen falls back to its Alert", () => {
    expect(validationErrors(failed({ issues: [issue("name"), issue("role")] }), copy)).toBeNull();
  });
  it("is null for a reason-only 400", () => {
    expect(validationErrors(failed({ reason: "INVALID_DATASET_ID" }), copy)).toBeNull();
  });
  it("is null for other errors", () => {
    expect(validationErrors(new ApiError(409, "EMAIL_TAKEN", "x"), copy)).toBeNull();
    expect(validationErrors(new Error("x"), copy)).toBeNull();
  });
});

describe("apiPath", () => {
  it("encodes every interpolated segment", () => {
    expect(apiPath`/invitations/${"../../auth/me"}/accept`).toBe("/invitations/..%2F..%2Fauth%2Fme/accept");
    expect(apiPath`/orgs/${"a b?c"}`).toBe("/orgs/a%20b%3Fc");
  });
  it("rejects segments the URL parser would resolve away", () => {
    for (const bad of ["", ".", ".."]) expect(() => apiPath`/orgs/${bad}`).toThrow(ApiError);
    expect(() => apiPath`/orgs/${".."}`).toThrow(expect.objectContaining({ status: 404 }));
  });
});

describe("errorCopy", () => {
  it("keeps the network copy for network failures and 5xx", () => {
    expect(errorCopy(new ApiError(0, "NETWORK_ERROR", "x"))).toBe(NETWORK_COPY);
    expect(errorCopy(new ApiError(502, "ERROR", "x"))).toBe(NETWORK_COPY);
  });
  it("does not blame the network for an unmapped 4xx", () => {
    expect(errorCopy(new ApiError(400, "VALIDATION_FAILED", "x"))).not.toBe(NETWORK_COPY);
    expect(errorCopy(new ApiError(404, "NOT_FOUND", "x"))).not.toBe(NETWORK_COPY);
  });
});

describe("makeQueryClient offline", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock.mockRejectedValue(new TypeError("Failed to fetch")));
    onlineManager.setOnline(false);
  });
  afterEach(() => {
    onlineManager.setOnline(true);
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it("a mutation fails with NETWORK_ERROR instead of pausing until reconnect", async () => {
    const observer = new MutationObserver(makeQueryClient(), { mutationFn: () => api("/invitations/t/accept", { method: "POST" }) });
    await expect(observer.mutate()).rejects.toMatchObject({ status: 0, code: "NETWORK_ERROR" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("a query fails with NETWORK_ERROR instead of pausing", async () => {
    const client = makeQueryClient();
    const query = client.fetchQuery({ queryKey: ["me"], queryFn: () => api("/auth/me"), retry: false });
    await expect(query).rejects.toMatchObject({ status: 0, code: "NETWORK_ERROR" });
  });
});
