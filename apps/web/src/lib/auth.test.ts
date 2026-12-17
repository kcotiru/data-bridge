import { describe, expect, it } from "vitest";
import { ApiError } from "./api";
import { homeOrgId, inviteTokenFrom, type InvitePreview, type Me, pickInviteState, validInviteToken } from "./auth";

const me = (lastOrgId: string | null, orgIds: string[]): Me => ({
  user: { id: "u1", email: "jane@example.com", name: "Jane Doe" },
  memberships: orgIds.map((orgId) => ({ orgId, orgName: orgId, role: "OWNER" })),
  lastOrgId,
});

describe("homeOrgId", () => {
  it("uses lastOrgId when the user is still a member", () => {
    expect(homeOrgId(me("b", ["a", "b"]))).toBe("b");
  });
  it("falls back to the first membership when lastOrgId is gone or unset", () => {
    expect(homeOrgId(me("gone", ["a", "b"]))).toBe("a");
    expect(homeOrgId(me(null, ["a"]))).toBe("a");
  });
  it("is null with no memberships", () => {
    expect(homeOrgId(me("a", []))).toBeNull();
  });
});

describe("inviteTokenFrom", () => {
  it("reads the token from an invite path", () => {
    expect(inviteTokenFrom("/invite/abc_-123")).toBe("abc_-123");
  });
  it("ignores anything else", () => {
    expect(inviteTokenFrom(null)).toBeNull();
    expect(inviteTokenFrom("/invite/")).toBeNull();
    expect(inviteTokenFrom("/invite/a/b")).toBeNull();
    expect(inviteTokenFrom("/orgs/a/dashboard")).toBeNull();
  });
});

describe("validInviteToken", () => {
  it("keeps url-safe tokens and drops anything that could change the request path", () => {
    expect(validInviteToken("abc_-123")).toBe("abc_-123");
    expect(validInviteToken("../../auth/me")).toBeNull();
    expect(validInviteToken("..")).toBeNull();
    expect(validInviteToken("a%2Fb")).toBeNull();
    expect(validInviteToken("")).toBeNull();
  });
});

describe("pickInviteState", () => {
  const ok = <T,>(data: T) => ({ isPending: false, isError: false, error: null, data });
  const failed = (error: unknown) => ({ isPending: false, isError: true, error, data: undefined });
  const pending = { isPending: true, isError: false, error: null, data: undefined };
  const preview = (p: InvitePreview) => ok(p);
  const open = preview({ status: "PENDING", orgName: "Northwind", role: "MEMBER", email: "jane@example.com" });
  const jane = ok(me(null, ["a"]));
  const bob = ok({ ...me(null, ["a"]), user: { id: "u2", email: "bob@example.com", name: "Bob" } });
  const janeUpper = ok({ ...me(null, ["a"]), user: { id: "u1", email: "Jane@example.com", name: "Jane" } });
  const loggedOut = failed(new ApiError(401, "UNAUTHENTICATED", "x"));

  it.each([
    ["invalid token", null, jane, null, "invalid"],
    ["invalid token waits for me", null, pending, null, "loading"],
    ["preview loading", pending, jane, null, "loading"],
    ["me loading", open, pending, null, "loading"],
    ["preview 404", failed(new ApiError(404, "NOT_FOUND", "x")), jane, null, "invalid"],
    ["preview network error", failed(new ApiError(0, "NETWORK_ERROR", "x")), jane, null, "previewError"],
    ["expired", preview({ status: "EXPIRED" }), jane, null, "EXPIRED"],
    ["revoked", preview({ status: "REVOKED" }), jane, null, "REVOKED"],
    ["accepted", preview({ status: "ACCEPTED" }), jane, null, "ACCEPTED"],
    ["override gone beats a pending preview", open, jane, "gone", "gone"],
    ["override member beats a pending preview", open, jane, "member", "member"],
    ["override invalid beats a pending preview", open, jane, "invalid", "invalid"],
    ["override beats a changed preview", preview({ status: "REVOKED" }), jane, "gone", "gone"],
    ["me 401 is logged out", open, loggedOut, null, "loggedOut"],
    ["me network error is logged out", open, failed(new ApiError(0, "NETWORK_ERROR", "x")), null, "loggedOut"],
    // TanStack Query keeps the last good data after a failed refetch (Accept 401, then me refetch 401).
    ["me refetch 401 with stale data is logged out", open, { ...loggedOut, data: jane.data }, null, "loggedOut"],
    [
      "me refetch network error with stale data is logged out",
      open,
      { ...failed(new ApiError(0, "NETWORK_ERROR", "x")), data: jane.data },
      null,
      "loggedOut",
    ],
    ["same email is ready", open, jane, null, "ready"],
    ["different email is a mismatch", open, bob, null, "mismatch"],
    ["the email comparison is exact", open, janeUpper, null, "mismatch"],
  ] as const)("%s", (_label, invite, user, override, expected) => {
    expect(pickInviteState(invite, user, override)).toBe(expected);
  });
});
