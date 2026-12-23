import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { translatorFor } from "@reslope/contracts/i18n";
import {
  addPerson, EXPIRY_LABEL, expiryChoiceOf, expiryDaysFor, expiryText, isEmailLike, needsPrivateNudge, personKey, personLabel,
  POLICY_HINT, POLICY_SHORT, removePerson, searchShouldRun, shareSettingsPatch, viaLabel, viewerLabel,
  type ExpiryChoice, type ShareListItem,
} from "@reslope/ui/sharing/share-model";
import { readExpiry, readLabel, readPolicy } from "@/lib/sharing/links";
import { EXPIRY_DAYS, SHARE_POLICIES } from "@/lib/types";

const DAY = 86_400_000, NOW = 1_800_000_000_000, t = translatorFor("en");
const share = (change: Partial<ShareListItem> = {}): ShareListItem => ({ id: "sh_1", policy: "login", mode: "view", versionId: null, label: null,
  hasPasscode: false, createdAt: NOW - DAY, expiresAt: null, revokedAt: null, status: "live", url: null, grants: [], ...change });
const guest = (email: string) => ({ userId: null, email }), member = (userId: string, email: string | null = null) => ({ userId, email });

describe("what the server accepts", () => {
  const choices = Object.keys(EXPIRY_LABEL) as ExpiryChoice[];

  it("offers exactly the expiries the server allows, and reads them back as the same choice", () => {
    expect(choices.map(expiryDaysFor).filter(days => days !== null)).toEqual([...EXPIRY_DAYS]);
    for (const choice of choices) expect(expiryChoiceOf(readExpiry(expiryDaysFor(choice), NOW) ?? null, NOW)).toBe(choice);
  });

  it("offers exactly the server's policies, each with an explanation", () => {
    expect(Object.keys(POLICY_SHORT).sort()).toEqual([...SHARE_POLICIES].sort());
    expect(Object.keys(POLICY_HINT).sort()).toEqual([...SHARE_POLICIES].sort());
    for (const policy of SHARE_POLICIES) expect(readPolicy(policy, "login")).toBe(policy);
  });

  it("limits link names to a length the server allows", () => {
    for (const file of ["new-link-dialog", "share-link-card"]) {
      const limit = Number(/maxLength=\{(\d+)\}/.exec(readFileSync(`packages/ui/sharing/${file}.tsx`, "utf8"))?.[1]);
      expect(readLabel("x".repeat(limit))).toHaveLength(limit);
    }
  });
});

it("says how much time is left, rounded up", () => {
  expect(expiryText(null, NOW, t)).toBe("Never expires");
  expect(expiryText(NOW - 1, NOW, t)).toBe("Expired");
  expect(expiryText(NOW + DAY / 2, NOW, t)).toBe("Expires in less than 1 day");
  expect(expiryText(NOW + 3 * DAY, NOW, t)).toBe("Expires in 3 days");
  expect(expiryChoiceOf(NOW - DAY, NOW)).toBe("7d");
});

it("warns about an open address only while an active link is stricter than it", () => {
  for (const policy of ["login", "people", "passcode"] as const) expect(needsPrivateNudge("unlisted", [share({ policy })])).toBe(true);
  expect(needsPrivateNudge("private", [share()])).toBe(false);
  expect(needsPrivateNudge("public", [])).toBe(false);
  expect(needsPrivateNudge("public", [share({ policy: "public" })])).toBe(false);
  expect(needsPrivateNudge("public", [share({ status: "revoked" }), share({ status: "expired" })])).toBe(false);
});

describe("people", () => {
  it("recognizes the same person by account, or by address whatever its case", () => {
    expect(addPerson([guest("A@x.com")], guest("a@X.com"))).toHaveLength(1);
    expect(addPerson([member("u1")], member("u2"))).toHaveLength(2);
    expect(removePerson([guest("A@x.com"), member("u1")], guest("a@x.com"))).toEqual([member("u1")]);
    expect(personKey(member("u1", "a@x.com"))).not.toBe(personKey(guest("a@x.com")));
  });

  it("names people by display name, then address, then id", () => {
    expect(personLabel({ ...member("u1", "a@x.com"), displayName: "Ada" }, t)).toBe("Ada");
    expect(personLabel(member("u1", "a@x.com"), t)).toBe("a@x.com");
    expect(personLabel(member("u1"), t)).toBe("u1");
  });

  it("accepts only addresses for people without an account and searches from two characters", () => {
    expect(["a@x.com", "  a@x.com  ", "Ada", "a@x", "a b@x.com"].map(isEmailLike)).toEqual([true, true, false, false, false]);
    expect(["a", " a ", "ab"].map(searchShouldRun)).toEqual([false, false, true]);
  });
});

it("names visitors and the links they came through", () => {
  const visitor = { userId: null, displayName: null, email: null };
  expect(viewerLabel(visitor, t)).toBe("Not signed in");
  expect(viewerLabel({ userId: "u1", displayName: "Ada", email: "a@x.com" }, t)).toBe("Ada");
  expect(viewerLabel({ ...visitor, userId: "u1" }, t)).toBe("u1");
  expect(viaLabel("sh_1", [share({ label: "Client" })], t)).toBe("Client");
  expect(viaLabel("sh_1", [share({ policy: "passcode" })], t)).toBe("Passcode");
  expect(viaLabel("sh_deadbeef99", [], t)).toBe("sh_deadb");
});

describe("saving changes to a link", () => {
  it("sends only what differs, so an untouched expiry never restarts", () => {
    const link = share({ label: "Team", policy: "public", expiresAt: NOW + 7 * DAY });
    expect(shareSettingsPatch(link, {}, NOW)).toEqual({});
    expect(shareSettingsPatch(link, { label: " Team ", policy: "public", expiry: "7d" }, NOW)).toEqual({});
    expect(shareSettingsPatch(link, { policy: "login" }, NOW)).toEqual({ policy: "login" });
    expect(shareSettingsPatch(link, { expiry: "30d" }, NOW)).toEqual({ expiresInDays: 30 });
    expect(shareSettingsPatch(link, { expiry: "never", label: " " }, NOW)).toEqual({ expiresInDays: null, label: null });
  });

  it("sends the people only for a people link, and only when the set changed", () => {
    const link = share({ policy: "people", grants: [member("u1"), guest("a@x.com")] });
    expect(shareSettingsPatch(link, { people: [guest("A@x.com"), member("u1")] }, NOW)).toEqual({});
    expect(shareSettingsPatch(link, { people: [] }, NOW)).toEqual({ grants: [] });
    expect(shareSettingsPatch(link, { people: [], policy: "login" }, NOW)).toEqual({ policy: "login" });
  });
});
