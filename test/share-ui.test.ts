import { expect, it } from "vitest";
import { isEmailLike, searchShouldRun } from "../packages/ui/sharing/use-member-search";

it("recognizes a full email address and searches from two characters", () => {
  expect(["a@x.com", "  a@x.com  ", "Ada", "a@x", "a b@x.com"].map(isEmailLike)).toEqual([true, true, false, false, false]);
  expect(["a", " a ", "ab"].map(searchShouldRun)).toEqual([false, false, true]);
});
