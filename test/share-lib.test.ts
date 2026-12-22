import { expect, it } from "vitest";
import { buildPasscodeCookie, createShareToken, hashPasscode, hashToken, hasPasscodeCookie, isLive } from "@/lib/share";
import { newPasscode } from "@/lib/sharing/passcodes";
import type { ShareRow } from "@/lib/types";

it("issues independent URL components and stable hexadecimal lookup keys", () => {
  const tokens = Array.from({ length: 40 }, () => createShareToken());
  expect(new Set(tokens).size).toBe(tokens.length);
  for (const token of tokens) {
    expect(token).toMatch(/^[\w-]{30,}$/);
    const key = hashToken(token);
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    expect(key).not.toContain(token);
    expect(hashToken(token)).toEqual(key);
  }
});

it("generates six readable characters and ignores surrounding whitespace and case on input", () => {
  for (const code of Array.from({ length: 40 }, () => newPasscode())) {
    expect(code).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
    expect(hashPasscode(" " + code.toLowerCase() + "\t")).toEqual(hashPasscode(code));
  }
  expect(hashPasscode("abc234")).toBe(hashPasscode("ABC234"));
  expect(hashPasscode("  ABC234 ")).toBe(hashPasscode("ABC234"));
  expect(hashPasscode("ABC234")).not.toEqual(hashPasscode("ABC235"));
});

it.each([
  ["permanent", null, null, true], ["one tick left", null, 101, true],
  ["at the deadline", null, 100, false], ["past the deadline", null, 99, false],
  ["revoked permanent link", 1, null, false], ["revoked before expiry", 1, 101, false],
] as const)("link validity at time 100 for %s", (_, revokedAt, expiresAt, live) => {
  expect(isLive({ revokedAt, expiresAt }, 100)).toBe(live);
});

it("uses the current clock for permanent and revoked links", () => {
  expect(isLive({ expiresAt: null, revokedAt: null })).toBe(true);
  expect(isLive({ expiresAt: null, revokedAt: 1 })).toBe(false);
  expect(isLive({ expiresAt: Date.now() + 1_000_000, revokedAt: 1 })).toBe(false);
});

const link: ShareRow = {
  id: "link", siteId: "site", tokenHash: "lookup", policy: "passcode", mode: "view",
  passcodeHash: hashPasscode("ABC234"), hasPasscode: true, createdAt: 0,
  versionId: null, label: null, createdBy: null, createdAnonId: null, revokedAt: null, expiresAt: null,
};
function visit(cookie = "", protocol = "https") {
  return new Request(protocol + "://reader.example/v/link", { headers: { cookie, "x-forwarded-proto": protocol } });
}

it.each(["https", "http"])("returns an HttpOnly proof over %s", async protocol => {
  const [pair, ...attributes] = (await buildPasscodeCookie(visit("", protocol), link)).split("; ");
  expect(attributes).toContain("HttpOnly");
  expect(attributes.includes("Secure")).toBe(protocol === "https");
  expect(await hasPasscodeCookie(visit(pair, protocol), link)).toBe(true);
});

it.each([
  "missing", "fabricated", "signature changed", "different link", "renamed for a sibling", "code rotated",
])("refuses a proof when %s", async reason => {
  const target = { ...link };
  const [issued] = (await buildPasscodeCookie(visit(), link)).split(";");
  let cookie = issued;
  switch (reason) {
    case "missing": cookie = ""; break;
    case "fabricated": cookie = "ah_pass_link=9999999999999.abc"; break;
    case "signature changed": cookie = issued.slice(0, issued.lastIndexOf(".") + 1) + "deadbeef"; break;
    case "different link": target.id = "other"; break;
    case "renamed for a sibling": target.id = "other"; cookie = issued.replace("pass_link=", "pass_other="); break;
    case "code rotated": target.passcodeHash = hashPasscode("XYZ789"); break;
  }
  if (reason === "signature changed") expect(cookie).not.toBe(issued);
  expect(await hasPasscodeCookie(visit(cookie), target)).toBe(false);
});
