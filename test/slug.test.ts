import { expect, it } from "vitest";
import { createSlug } from "@/lib/metadata-model";

it("creates slugs a command line cannot mistake for an option", () => {
  const slugs = Array.from({ length: 5000 }, createSlug);
  expect(slugs.filter(slug => !/^[A-Za-z0-9_][A-Za-z0-9_-]{11}$/.test(slug))).toEqual([]);
});
