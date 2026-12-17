import { describe, expect, it } from "vitest";
import type { FieldType, Value } from "./types";
import { EMAIL_RE, validateValue } from "./validate";

const check = (type: FieldType, v: Value, required = false) => validateValue({ type, required }, v);
const errType = (type: FieldType, v: Value, required = false) => {
  const r = check(type, v, required);
  return r.ok ? "ok" : r.errorType;
};

describe("validateValue (no transforms)", () => {
  it("NUMBER accepts a strict decimal string", () => {
    expect(check("NUMBER", "-12.5")).toEqual({ ok: true, value: -12.5 });
    expect(check("NUMBER", 3)).toEqual({ ok: true, value: 3 });
    expect(errType("NUMBER", "1,000")).toBe("INVALID_NUMBER");
  });

  it("NUMBER rejects a decimal string too large to be finite, quoting the input", () => {
    const r = check("NUMBER", "9".repeat(400));
    expect(r.ok ? "ok" : r.errorType).toBe("INVALID_NUMBER");
    expect(r.ok ? "" : r.reason).toContain('"999');
  });

  it("DATE keeps a year below 1000 unchanged", () => {
    expect(check("DATE", "0123-05-01")).toEqual({ ok: true, value: "0123-05-01" });
  });

  it("DATE accepts strict valid YYYY-MM-DD only", () => {
    expect(check("DATE", "2024-01-31")).toEqual({ ok: true, value: "2024-01-31" });
    expect(errType("DATE", "2024-13-01")).toBe("INVALID_DATE");
    expect(errType("DATE", "2024-1-31")).toBe("INVALID_DATE");
  });

  it("BOOLEAN accepts true/false strings only", () => {
    expect(check("BOOLEAN", "true")).toEqual({ ok: true, value: true });
    expect(check("BOOLEAN", "false")).toEqual({ ok: true, value: false });
    expect(errType("BOOLEAN", "yes")).toBe("INVALID_BOOLEAN");
    expect(errType("BOOLEAN", "TRUE")).toBe("INVALID_BOOLEAN");
  });

  it("EMAIL uses the pragmatic regex", () => {
    expect(errType("EMAIL", "bob@")).toBe("INVALID_EMAIL");
    expect(check("EMAIL", "a.b+c@d.io")).toEqual({ ok: true, value: "a.b+c@d.io" });
  });

  it("EMAIL rejects a 1 MiB adversarial cell fast (no regex backtracking)", () => {
    const cell = "a@" + "a.".repeat(524_286) + "@"; // 1,048,575 chars
    const start = performance.now();
    expect(errType("EMAIL", cell)).toBe("INVALID_EMAIL");
    expect(performance.now() - start).toBeLessThan(50);
  });

  it("EMAIL rejects values over 254 characters", () => {
    expect(errType("EMAIL", `${"a".repeat(245)}@d.io`)).toBe("ok"); // 250 chars
    expect(errType("EMAIL", `${"a".repeat(250)}@d.io`)).toBe("INVALID_EMAIL"); // 255 chars
  });

  it("EMAIL regex is linear on an adversarial string under the length cap", () => {
    expect(errType("EMAIL", "a@" + "a.".repeat(98) + "@")).toBe("INVALID_EMAIL"); // 199 chars
    const start = performance.now();
    expect(EMAIL_RE.test("a@" + "a.".repeat(50_000) + "@")).toBe(false);
    expect(performance.now() - start).toBeLessThan(50);
  });

  it("EMAIL still needs a dot in the domain and no empty labels", () => {
    expect(errType("EMAIL", "a@b")).toBe("INVALID_EMAIL");
    expect(errType("EMAIL", "a@b..io")).toBe("INVALID_EMAIL");
    expect(errType("EMAIL", "a@b.io.")).toBe("INVALID_EMAIL");
    expect(check("EMAIL", "a@mail.d.io")).toEqual({ ok: true, value: "a@mail.d.io" });
  });

  it("a value of the wrong JS type is TYPE_MISMATCH", () => {
    expect(errType("NUMBER", true)).toBe("TYPE_MISMATCH");
    expect(errType("BOOLEAN", 1)).toBe("TYPE_MISMATCH");
    expect(errType("STRING", 5)).toBe("TYPE_MISMATCH");
    expect(errType("DATE", 20240131)).toBe("TYPE_MISMATCH");
  });

  it("empty is REQUIRED_MISSING when required and null when optional", () => {
    expect(errType("STRING", "", true)).toBe("REQUIRED_MISSING");
    expect(errType("NUMBER", null, true)).toBe("REQUIRED_MISSING");
    expect(check("STRING", "")).toEqual({ ok: true, value: null });
  });

  it("the reason quotes the value", () => {
    const r = check("EMAIL", "bob@");
    expect(r.ok ? "" : r.reason).toBe('"bob@" is not a valid email address');
  });
});
