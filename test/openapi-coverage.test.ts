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

type Described = { requestBody?: object; responses: Record<string, { content?: object }> };
const described = Object.entries(document.paths as Record<string, Record<string, Described>>)
  .flatMap(([path, item]) => Object.entries(item).filter(([method]) => method !== "parameters")
    .map(([method, operation]) => ({ method: method.toUpperCase(), name: method.toUpperCase() + " " + path, ...operation })));

/** Operations that answer 200 with nothing in it. */
const emptyAnswers = ["POST /oauth/revoke"];

it("describes what every operation answers", () => {
  // 204 and a redirect have no content to describe.
  const missing = described.filter(({ name, responses }) => {
    const success = Object.entries(responses).filter(([status]) => /^[23]/.test(status));
    return !emptyAnswers.includes(name) && !success.some(([status, { content }]) => Object.keys(content ?? {}).length || status === "204" || /^30[237]$/.test(status));
  });
  expect(missing.map(({ name }) => name)).toEqual([]);
});

/** POST, PUT and PATCH that take no body, each with what says the rest. */
const noBody: Record<string, string> = {
  "POST /api/v1/admin/reconcile": "its one choice is in the query",
  "PUT /api/v1/me/pins/{slug}": "the address names the artifact",
  "POST /api/v1/artifacts/{slug}/permissions": "the edit token is in a header or the query",
  "POST /api/v1/auth/app-session": "the access token names the account",
  "POST /api/v1/auth/logout": "the cookies name the sessions",
  "POST /oauth/userinfo": "the access token names the account",
  "POST /api/v1/artifacts/{slug}/connectors/{name}/run": "the address names the connector",
  "POST /api/v1/uploads/{versionId}/retry": "the address names the upload",
  "POST /api/v1/uploads/{versionId}/handoff": "the address names the upload",
};

it("describes the body of every POST, PUT and PATCH that takes one", () => {
  const without = described.filter(({ method, requestBody }) => /^(POST|PUT|PATCH)$/.test(method) && !requestBody).map(({ name }) => name);
  expect(without.sort()).toEqual(Object.keys(noBody).sort());
});
