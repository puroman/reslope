import { expect, it } from "vitest";
import { localeFromSearch, resolveLocale, translatorFor } from "@reslope/contracts/i18n";
import { relTime } from "@reslope/ui/rel-time";

it("uses English for unsupported preferences and preserves missing placeholders", () => {
  const locale = resolveLocale("zh-CN", "zh-Hans,fr;q=0.9");
  expect(locale).toBe("en");
  expect(translatorFor(locale)("{n} files in {folder}", { n: 7 })).toBe("7 files in {folder}");
});

it.each([
  ["?x=1&lang=en-US", "en"],
  ["?lang=zh-CN", null],
  ["?lang=fr", null],
  ["?x=1", null],
])("resolves the language override in %s", (search, expected) => {
  expect(localeFromSearch(search)).toBe(expected);
});

const minute = 60_000, hour = 60 * minute, day = 24 * hour;
it.each([
  [30_000, "Just now"],
  [minute, "1 minute ago"],
  [5 * minute, "5 minutes ago"],
  [hour, "1 hour ago"],
  [3 * hour, "3 hours ago"],
  [day, "1 day ago"],
  [2 * day, "2 days ago"],
  [45 * day, "12/1/2025"],
] as const)("formats an age of %i ms as %s", (age, expected) => {
  const now = Date.UTC(2026, 0, 15, 12, 0, 0);
  expect(relTime(now - age, translatorFor("en"), "en", now)).toBe(expected);
});
