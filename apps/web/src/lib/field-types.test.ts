import { describe, expect, it } from "vitest";
import { cellText, deriveKey, followKey, formatBytes, formatDuration } from "./field-types";

describe("deriveKey", () => {
  it.each<[string, string]>([
    ["Email address", "email_address"],
    ["Prénom", "prenom"],
    ["2024 revenue (€)", "f_2024_revenue"],
    ["  Full   Name  ", "full_name"],
    ["SKU-ID / v2", "sku_id_v2"],
    ["€€€", ""],
    ["", ""],
  ])("%j gives %j", (label, key) => {
    expect(deriveKey(label)).toBe(key);
  });

  it("cuts to 63 characters and drops a trailing underscore", () => {
    const key = deriveKey(`${"a".repeat(62)} b`);
    expect(key).toBe("a".repeat(62));
    expect(deriveKey("x".repeat(80))).toHaveLength(63);
  });
});

describe("followKey", () => {
  it("fills a new row's key from its label", () => {
    expect(followKey({ fieldId: null, manual: false }, "Signed up")).toBe("signed_up");
  });

  it("leaves a key the user typed alone", () => {
    expect(followKey({ fieldId: null, manual: true }, "Signed up")).toBeNull();
  });

  it("never renames a saved field's key", () => {
    expect(followKey({ fieldId: "f1", manual: false }, "Signed up")).toBeNull();
  });
});

describe("cellText", () => {
  it("is null for an empty cell", () => {
    expect(cellText("STRING", null)).toBeNull();
    expect(cellText("NUMBER", undefined)).toBeNull();
  });

  it("formats numbers without rounding away stored digits", () => {
    expect(cellText("NUMBER", 1234.56789)).toBe(new Intl.NumberFormat(undefined, { maximumFractionDigits: 20 }).format(1234.56789));
    expect(cellText("NUMBER", 1234.56789)).toContain("56789");
  });

  it("reads a date in UTC, so the day never shifts", () => {
    const utc = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 0, 1)));
    expect(cellText("DATE", "2026-01-01")).toBe(utc);
  });

  it("writes booleans as True and False", () => {
    expect(cellText("BOOLEAN", true)).toBe("True");
    expect(cellText("BOOLEAN", false)).toBe("False");
  });

  it("falls back to the raw value when it doesn't match the type", () => {
    expect(cellText("NUMBER", "12abc")).toBe("12abc");
    expect(cellText("DATE", "2026-13")).toBe("2026-13");
    expect(cellText("BOOLEAN", "yes")).toBe("yes");
  });
});

describe("formatBytes", () => {
  const unit = (n: number, u: "kilobyte" | "megabyte") =>
    new Intl.NumberFormat(undefined, { style: "unit", unit: u, maximumFractionDigits: 1 }).format(n);
  it.each<[number, string]>([
    [870_400, unit(850, "kilobyte")],
    [345, unit(0.3, "kilobyte")],
    [2_202_010, unit(2.1, "megabyte")],
    [20_971_520, unit(20, "megabyte")],
  ])("%i bytes", (n, text) => expect(formatBytes(n)).toBe(text));
});

describe("formatDuration", () => {
  it.each<[number, string]>([
    [400, "Under a second"],
    [8_000, "8 s"],
    [134_000, "2 min 14 s"],
    [3_900_000, "1 h 5 min"],
    [7_200_000, "2 h"],
  ])("%i ms is %s", (ms, text) => expect(formatDuration(ms)).toBe(text));
});
