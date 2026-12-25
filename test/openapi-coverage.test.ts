import { expect, it } from "vitest";
// @ts-expect-error The generator is a plain script without types.
import document from "../scripts/migration/openapi.mjs";
import { listedAddresses } from "./fixtures/api-contract";

/** Parameter names differ between the two documents, so only their places count. */
const address = (text: string) => text.replace(/<[^>]+>|\{[^}]+\}/g, "{}");

it("describes every public operation of docs/API.md", () => {
  const described = new Set(Object.entries(document.paths as Record<string, object>)
    .flatMap(([path, item]) => Object.keys(item).map(method => address(method.toUpperCase() + " " + path))));
  const missing = listedAddresses("Public addresses").filter(listed => !described.has(address(listed)));
  expect(missing).toEqual([]);
});
