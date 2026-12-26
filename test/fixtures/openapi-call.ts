import { expect } from "vitest";
import { routes } from "../../apps/api/src/http/listener";
// @ts-expect-error The generator is a plain script without types.
import document from "../../scripts/migration/openapi.mjs";
import { home, type Member } from "./agent-account";
import { schemaProblems } from "./openapi-schema";

/** The operations whose success answer a test file has checked. */
export const covered = new Set<string>();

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
