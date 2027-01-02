import { randomBytes } from "node:crypto";
import { expect } from "vitest";
import { sha256hex } from "@/lib/crypto";
import { insertOauthTokens } from "@/lib/db-accounts";
import { createId } from "@/lib/metadata-model";
import { routes } from "./page-routes";
// @ts-expect-error The generator is a plain script without types.
import document from "../../scripts/migration/openapi.mjs";
import { bearer, home, type Member } from "./agent-account";
import { schemaProblems } from "./openapi-schema";
import type { Headers } from "./scoped-tokens";

/** The operations whose success answer a test file has checked. */
export const covered = new Set<string>();

/** The operations of Sites come from one list, and the tests of Sites call each of them. */
export const notOfSites = ({ operationId }: { operationId: string }) => !/^sites[A-Z]/.test(operationId);

type Options = { as?: Member; body?: unknown; headers?: Record<string, string>; query?: string; status?: number; sent?: { cookie?: string } };

/** Sends a request to the real handlers and holds the success answer against the description of the operation. */
export async function call(method: string, path: string, params: string[] = [], { as, body, headers = {}, query = "", status = 200, sent }: Options = {}) {
  let next = 0;
  const address = "/api/v1/" + path.replace(/\{[^}]+\}/g, () => params[next++]!);
  const raw = body instanceof Uint8Array, form = body instanceof FormData;
  const reply = await routes("", new AbortController().signal).request(home + address + query, {
    method,
    headers: {
      origin: home, ...as?.headers,
      ...(body !== undefined && !form && { "content-type": raw ? "application/octet-stream" : "application/json" }), ...headers,
    },
    body: body === undefined ? undefined : raw ? body as Uint8Array<ArrayBuffer> : form ? body : JSON.stringify(body),
  });
  const name = `${method} /api/v1/${path}`;
  const operation = document.paths["/api/v1/" + path]?.[method.toLowerCase()];
  expect(operation, name + " is described").toBeDefined();
  expect(reply.status, name + " " + (reply.status === status ? "" : await reply.clone().text())).toBe(status);
  const described = operation.responses[status];
  expect(described, `${name} describes ${status}`).toBeDefined();
  // What a test sends is described, and what the server did without is not called required.
  const inQuery = [...document.paths["/api/v1/" + path].parameters ?? [], ...operation.parameters ?? []].filter(each => each.in === "query");
  const sentNames = [...new URLSearchParams(query).keys()];
  if (status < 400) {
    expect(inQuery.map(each => each.name), name + " describes its query").toEqual(expect.arrayContaining(sentNames));
    expect(sentNames, name + " needs what it calls required").toEqual(expect.arrayContaining(inQuery.filter(each => each.required).map(each => each.name)));
  }
  const set = reply.headers.get("set-cookie");
  if (sent && set) {
    expect(Object.keys(described.headers ?? {}), name + " describes its cookie").toContain("Set-Cookie");
    sent.cookie = set.split(";")[0];
  }
  // For a refusal it is enough that the status is listed.
  if (status >= 400) return undefined as never;
  const type = reply.headers.get("content-type")!.split(";")[0]!;
  expect(Object.keys(described.content ?? {}), name + " content type").toContain(type);
  covered.add(operation.operationId);
  if (type !== "application/json") return undefined as never;
  const answer = await reply.json();
  expect(schemaProblems(document, described.content[type].schema, answer), name + " " + JSON.stringify(answer)).toEqual([]);
  return answer;
}

/** The access of a connected app. */
export async function appToken({ id: userId }: Member, scope: string, resource = home + "/api") {
  const secret = "aho_" + randomBytes(24).toString("base64url"), grantId = createId("grant"), now = Date.now(), until = now + 3_600_000;
  const row = { grantId, userId, clientId: "https://notes.example.org/app.json", clientName: "Notes", scope, resource,
    grantCreatedAt: now, createdAt: now, expiresAt: until, absoluteExpiresAt: until, lastUsedAt: null, revokedAt: null };
  // A connection that can be renewed has both, and only such a one opens a browser session.
  await insertOauthTokens([{ ...row, id: sha256hex(secret), kind: "access" }, { ...row, id: createId("refresh"), kind: "refresh" }]);
  return { grantId, headers: bearer(secret) as Headers };
}
