import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { hashToken, newSessionToken } from "./auth.service";

describe("session tokens", () => {
  it("hashToken is the hex sha256 of the token", () => {
    expect(hashToken("abc")).toBe(createHash("sha256").update("abc").digest("hex"));
  });

  it("newSessionToken returns distinct base64url tokens of 43+ chars", () => {
    const a = newSessionToken();
    const b = newSessionToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43,}$/);
    expect(a).not.toBe(b);
  });
});
