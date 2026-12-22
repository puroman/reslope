import { expect, it } from "vitest";
import { shareDiscussionUrl } from "@reslope/ui/sharing/share-model";

it("opens comments at the chosen section without changing the welcome setting", () => {
  const page = "https://example.test/v/a";
  for (const [query, expected] of [
    ["", "?comments=1"],
    ["?welcome=0&comments=all", "?welcome=0&comments=1"],
    ["?comments=all&welcome=0&comments=0", "?comments=1&welcome=0"],
  ]) {
    const link = shareDiscussionUrl(page + query + "#section");
    expect(link).toBe(page + expected + "#section");
  }
});
