import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { normalizeUnique } from "./normalize";

describe("normalizeUnique", () => {
  it("compares EMAIL lowercase", () => {
    expect(normalizeUnique("EMAIL", "Bob@X.com")).toBe(normalizeUnique("EMAIL", "bob@x.com"));
  });

  it("keeps STRING as-is", () => {
    expect(normalizeUnique("STRING", "Bob")).toBe("Bob");
  });

  it("uses canonical decimals for NUMBER", () => {
    expect(normalizeUnique("NUMBER", 1.5)).toBe("1.5");
    expect(normalizeUnique("NUMBER", 1.50)).toBe("1.5");
  });

  it("passes DATE and BOOLEAN through as text", () => {
    expect(normalizeUnique("DATE", "2024-01-31")).toBe("2024-01-31");
    expect(normalizeUnique("BOOLEAN", true)).toBe("true");
    expect(normalizeUnique("BOOLEAN", false)).toBe("false");
  });

  it("empty and null never take part", () => {
    expect(normalizeUnique("STRING", "")).toBeNull();
    expect(normalizeUnique("NUMBER", null)).toBeNull();
  });

  it("hashes text longer than 512 characters", () => {
    const long = "a".repeat(513);
    expect(normalizeUnique("STRING", long)).toBe("sha256:" + createHash("sha256").update(long).digest("hex"));
    expect(normalizeUnique("STRING", "a".repeat(512))).toBe("a".repeat(512));
  });

  it("hashes short text that looks like a hash, so it cannot collide with one", () => {
    const fake = "sha256:" + createHash("sha256").update("a".repeat(513)).digest("hex");
    expect(normalizeUnique("STRING", fake)).not.toBe(normalizeUnique("STRING", "a".repeat(513)));
  });
});
