import { describe, expect, it } from "vitest";
import { safeNext } from "./safe-next";

describe("safeNext", () => {
  it.each([
    "/invite/abc123",
    "/orgs/o1/dashboard",
    "/orgs/o1/imports?status=FAILED&page=2",
    "/",
  ])("keeps the same-origin path %s", (path) => {
    expect(safeNext(path)).toBe(path);
  });

  it.each([
    ["empty", ""],
    ["missing", null],
    ["undefined", undefined],
    ["protocol-relative", "//evil.example"],
    ["backslash after slash", "/\\evil.example"],
    ["leading backslashes", "\\\\evil.example"],
    ["encoded slashes", "%2F%2Fevil.example"],
    ["encoded slashes after a slash", "/%2F%2Fevil.example"],
    ["encoded backslash after a slash", "/%5Cevil.example"],
    ["javascript scheme", "javascript:alert(1)"],
    ["absolute https URL", "https://evil.example/path"],
    ["tab smuggled between slashes", "/\t/evil.example"],
    ["relative without a slash", "orgs/o1/dashboard"],
    ["dot segment before a double slash", "/.//evil.example"],
    ["encoded dot-dot before a double slash", "/%2e%2e//evil.example"],
    ["dot segment before a backslash", "/./\\evil.example"],
  ])("drops %s", (_label, value) => {
    expect(safeNext(value)).toBeNull();
  });
});
