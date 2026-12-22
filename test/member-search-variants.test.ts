import { describe, expect, it } from "vitest";
import { memberSearchVariants } from "@/lib/member-search-variants";

describe("member search variants", () => {
  it("transliterates and expands equivalent spellings", () => {
    expect(memberSearchVariants("Юр")).toEqual(expect.arrayContaining(["юр", "yur", "iur", "jur"]));
    for (const [input, output] of [["yar", "iar"], ["yor", "er"], ["khan", "han"], ["tsar", "tzar"]]) {
      expect(memberSearchVariants(input).some(v => v.startsWith(output))).toBe(true);
    }
  });
  it("expands common nicknames only when the whole input is a nickname", () => {
    expect(memberSearchVariants("Yura")).toEqual(expect.arrayContaining(["iurii", "yuri", "yury"]));
    expect(memberSearchVariants("sasha")).toContain("alexander");
    expect(memberSearchVariants("sash")).not.toContain("alexander");
    expect(memberSearchVariants("yuyayokhts").length).toBeLessThanOrEqual(8);
  });
  it("ignores inherited object keys and never yields a too-short prefix", () => {
    for (const term of ["constructor", "__proto__", "toString"]) expect(memberSearchVariants(term)).toContain(term.toLowerCase());
    for (const term of ["ьь", "ъь", "ьа", "kh", "yo", "io", "ts"]) expect(memberSearchVariants(term).every(v => v.length >= 2)).toBe(true);
  });
});
