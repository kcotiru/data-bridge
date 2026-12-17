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
    [" =1", "' =1"],
    ["\n=1", "'\n=1"],
    [" \t @SUM(A1)", "' \t @SUM(A1)"],
    ["\uFF1D1+1", "'\uFF1D1+1"],
    ["\uFF0B1", "'\uFF0B1"],
    ["\uFF0D1", "'\uFF0D1"],
    ["  \uFF20SUM(A1)", "'  \uFF20SUM(A1)"],
    [" -5", " -5"],
    ["  +3.2", "  +3.2"],
    ["\t-5", "'\t-5"],
    [" Bob", " Bob"],
  ])("%j -> %j", (cell, out) => expect(csvSafe(cell)).toBe(out));
});
