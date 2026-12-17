import { describe, expect, it } from "vitest";
import { csvSafe } from "./imports.service";

describe("csvSafe", () => {
  it.each([
    ["=SUM(A1:A2)", "'=SUM(A1:A2)"],
    ["+cmd|' /C calc'!A0", "'+cmd|' /C calc'!A0"],
    ["-2+3", "'-2+3"],
    ["@SUM(A1)", "'@SUM(A1)"],
    ["\t=1", "'\t=1"],
    ["\r=1", "'\r=1"],
    ["-", "'-"],
    ["-5", "-5"],
    ["+3.2", "+3.2"],
    ["-0.5e3", "-0.5e3"],
    ["Bob", "Bob"],
    ["a=b", "a=b"],
    ["", ""],
  ])("%j -> %j", (cell, out) => expect(csvSafe(cell)).toBe(out));
});
