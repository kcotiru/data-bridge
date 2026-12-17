import { describe, expect, it } from "vitest";
import { canInvite, canManage, canManageDatasets, canRename, canRevoke, grantableRoles, isLastOwner, type Role } from "./roles";

// Spec section 8 (and brief section 0). The API is the authority; these only decide what the UI shows.
describe("role helpers", () => {
  it.each<[Role, boolean, boolean, Role[]]>([
    // actor, canRename, canInvite, grantableRoles
    ["OWNER", true, true, ["OWNER", "ADMIN", "MEMBER"]],
    ["ADMIN", false, true, ["ADMIN", "MEMBER"]],
    ["MEMBER", false, false, []],
  ])("%s: rename %s, invite %s, grants %j", (actor, rename, invite, grants) => {
    expect(canRename(actor)).toBe(rename);
    expect(canInvite(actor)).toBe(invite);
    expect(grantableRoles(actor)).toEqual(grants);
  });

  it.each<[Role, boolean]>([
    // role, can create, edit and delete datasets (datasets brief section 0)
    ["OWNER", true],
    ["ADMIN", true],
    ["MEMBER", false],
  ])("canManageDatasets: %s is %s", (role, expected) => {
    expect(canManageDatasets(role)).toBe(expected);
  });

  it.each<[Role, Role, boolean]>([
    // actor, target role, can manage another member's row
    ["OWNER", "OWNER", true],
    ["OWNER", "ADMIN", true],
    ["OWNER", "MEMBER", true],
    ["ADMIN", "OWNER", false],
    ["ADMIN", "ADMIN", true],
    ["ADMIN", "MEMBER", true],
    ["MEMBER", "OWNER", false],
    ["MEMBER", "ADMIN", false],
    ["MEMBER", "MEMBER", false],
  ])("canManage: %s on a %s row is %s", (actor, target, expected) => {
    expect(canManage(actor, target, false)).toBe(expected);
  });

  it.each<Role>(["OWNER", "ADMIN", "MEMBER"])("canManage: never your own row (%s)", (role) => {
    expect(canManage(role, role, true)).toBe(false);
  });

  it.each<[Role, Role, boolean]>([
    // actor, invitation role, can revoke
    ["OWNER", "OWNER", true],
    ["OWNER", "ADMIN", true],
    ["OWNER", "MEMBER", true],
    ["ADMIN", "OWNER", false],
    ["ADMIN", "ADMIN", true],
    ["ADMIN", "MEMBER", true],
    ["MEMBER", "OWNER", false],
    ["MEMBER", "ADMIN", false],
    ["MEMBER", "MEMBER", false],
  ])("canRevoke: %s on a %s invitation is %s", (actor, invite, expected) => {
    expect(canRevoke(actor, invite)).toBe(expected);
  });

  it.each<[Role, Role[], boolean]>([
    // viewer role, member roles, is the last owner
    ["OWNER", ["OWNER", "ADMIN", "MEMBER"], true],
    ["OWNER", ["OWNER", "OWNER"], false],
    ["ADMIN", ["OWNER", "ADMIN"], false],
    ["MEMBER", ["OWNER", "MEMBER"], false],
  ])("isLastOwner: %s with %j is %s", (role, memberRoles, expected) => {
    expect(isLastOwner(role, memberRoles.map((r) => ({ role: r })))).toBe(expected);
  });
});
