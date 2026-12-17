import { ForbiddenException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import type { Role } from "../generated/prisma/client";
import { assertCanManage } from "./orgs.service";

// [actor, target, newRole (undefined = remove), allowed] from the spec section 8 RBAC matrix.
const rows: [Role, Role, Role | undefined, boolean][] = [
  ["OWNER", "OWNER", undefined, true],
  ["OWNER", "OWNER", "ADMIN", true],
  ["OWNER", "ADMIN", "OWNER", true],
  ["OWNER", "MEMBER", "OWNER", true],
  ["OWNER", "MEMBER", undefined, true],
  ["ADMIN", "OWNER", undefined, false],
  ["ADMIN", "OWNER", "MEMBER", false],
  ["ADMIN", "ADMIN", undefined, true],
  ["ADMIN", "ADMIN", "MEMBER", true],
  ["ADMIN", "MEMBER", "ADMIN", true],
  ["ADMIN", "MEMBER", undefined, true],
  ["ADMIN", "MEMBER", "OWNER", false],
  ["ADMIN", "ADMIN", "OWNER", false],
  ["MEMBER", "MEMBER", undefined, false],
  ["MEMBER", "MEMBER", "ADMIN", false],
  ["MEMBER", "ADMIN", undefined, false],
  ["MEMBER", "OWNER", undefined, false],
];

describe("assertCanManage", () => {
  it.each(rows)("%s on %s -> %s: allowed=%s", (actor, target, newRole, allowed) => {
    const call = () => assertCanManage(actor, target, newRole);
    if (allowed) expect(call).not.toThrow();
    else expect(call).toThrow(ForbiddenException);
  });
});
