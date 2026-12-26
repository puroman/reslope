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

type Operation = { security?: Record<string, unknown>[]; responses: Record<string, unknown> };
/** Every operation with the names of the sign-in schemes it accepts. */
const signIns = Object.entries(document.paths as Record<string, Record<string, Operation>>)
  .flatMap(([path, item]) => Object.entries(item).filter(([method]) => method !== "parameters").map(([method, operation]) => ({
    name: method.toUpperCase() + " " + path,
    schemes: (operation.security ?? []).flatMap(entry => Object.keys(entry)),
    responses: operation.responses,
  })));

it("names only sign-in schemes that it defines", () => {
  const defined = Object.keys(document.components.securitySchemes);
  expect(signIns.flatMap(({ name, schemes }) => schemes.filter(scheme => !defined.includes(scheme)).map(scheme => name + " " + scheme))).toEqual([]);
});

// The server answers 401 for a token or session that has ended, or for another account than the request names.
it("lists 401 for every operation that accepts a token or a session", () => {
  expect(signIns.filter(({ schemes, responses }) => schemes.length && !responses["401"]).map(({ name }) => name)).toEqual([]);
});
