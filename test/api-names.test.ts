import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { answersOldNames, KEPT, NEW_NAMES, withNewNames } from "@reslope/contracts/api-names";
import { createSite } from "@/lib/sites";
import { routes } from "../apps/api/src/http/listener";
// @ts-expect-error The generator is a plain script without types.
import document from "../scripts/migration/openapi.mjs";
import { home, member, separateAccounts } from "./fixtures/agent-account";
import { folderFiles } from "./helpers";
import { createArtifactClient } from "@reslope/client";

separateAccounts();

type Schema = { $ref?: string; type?: string; properties?: Record<string, Schema>; items?: Schema; additionalProperties?: Schema | boolean; oneOf?: Schema[]; anyOf?: Schema[]; allOf?: Schema[] };
type Operation = { responses?: Record<string, { content?: Record<string, { schema: Schema }> }>; requestBody?: { content?: Record<string, { schema: Schema }> } };

/** Every old name without its new one, and every object with keys that nobody can know, that a schema can hold. */
function gaps(schema: Schema | undefined, trail: string[] = [], seen: string[] = []): { alone: string[]; open: string[] } {
  const found = { alone: [] as string[], open: [] as string[] };
  const add = (part: Schema | undefined, step: string[] = [], refs = seen) => {
    const { alone, open } = gaps(part, [...trail, ...step], refs);
    found.alone.push(...alone);
    found.open.push(...open);
  };
  if (!schema) return found;
  if (schema.$ref) {
    const name = schema.$ref.split("/").pop()!;
    if (!seen.includes(name)) add(document.components.schemas[name], [], [...seen, name]);
    return found;
  }
  for (const [name, field] of Object.entries(schema.properties ?? {})) {
    if (NEW_NAMES[name] && !schema.properties![NEW_NAMES[name]]) found.alone.push([...trail, name].join("."));
    add(field, [name]);
  }
  if (typeof schema.additionalProperties === "object") { found.open.push(trail.join(".")); add(schema.additionalProperties, ["*"]); }
  add(schema.items);
  for (const part of [...schema.oneOf ?? [], ...schema.anyOf ?? [], ...schema.allOf ?? []]) add(part);
  return found;
}
const operations = Object.entries(document.paths as Record<string, Record<string, Operation>>)
  .flatMap(([path, item]) => Object.entries(item).map(([method, { responses, requestBody }]) => ({
    name: method.toUpperCase() + " " + path,
    asked: gaps(requestBody?.content?.["application/json"]?.schema),
    answered: gaps(Object.entries(responses ?? {}).find(([status]) => /^2/.test(status))?.[1].content?.["application/json"]?.schema),
  })));

it("has the new name beside every old one that the API describes, except in a comment's scope", () => {
  const alone = operations.flatMap(({ name, asked, answered }) => [...asked.alone, ...answered.alone].map(field => ({ name, field })));
  expect(alone.filter(({ field }) => !/(^|\.)(discussion|scope|space)\.siteId$/.test(field))).toEqual([]);
  expect(alone.length).toBeGreaterThan(0);
});

it("leaves every object alone whose keys are somebody's own names", () => {
  const inside = (field: string) => field.split(".").some(name => KEPT.includes(name));
  const touched = operations.filter(({ name }) => answersOldNames(name.split(" ")[1]!.replace(/\{[^}]+\}/g, "x")))
    .flatMap(({ name, answered }) => answered.open.filter(field => !inside(field)).map(field => name + " " + field));
  expect(touched).toEqual([]);
  const cards = { sites: { siteId: "a" } };
  expect(withNewNames({ cards, sites: [{ siteId: "a" }] })).toEqual({
    cards, sites: [{ siteId: "a", artifactId: "a" }], artifacts: [{ siteId: "a", artifactId: "a" }],
  });
});

it("lists every pair in the API guide", () => {
  const guide = readFileSync("docs/API.md", "utf8");
  const rows = guide.slice(guide.indexOf("| Old | New |")).split("\n\n")[0]!.split("\n").slice(2).map(row => row.split("|").slice(1, 3).map(cell => cell.match(/\w+/g)!));
  expect(Object.fromEntries(rows.flatMap(([old, now]) => old!.map((name, index) => [name, now![index]])))).toEqual(NEW_NAMES);
});

const send = (path: string, as: { headers: Record<string, string> }, method = "GET", body?: unknown) =>
  routes("", new AbortController().signal).request(home + "/api/v1/" + path, {
    method, headers: { origin: home, ...as.headers, ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });

it("takes the new name, the old one, or both if they agree", async () => {
  const as = await member(), [{ id }] = (await (await send("me/sharing/preferences", as)).json()).workspaces;
  const policy = { audience: "private", comments: true };
  for (const names of [{ workspaceId: id }, { tenantId: id }, { workspaceId: id, tenantId: id }] as Record<string, string>[]) {
    expect((await send("me/sharing/preferences", as, "PUT", { ...names, policy })).status).toBe(200);
    const read = await send("me/sharing/preferences?" + new URLSearchParams(names), as);
    expect((await read.json()).policy).toEqual(policy);
  }
  for (const [address, method, body] of [
    ["me/sharing/preferences", "PUT", { workspaceId: id, tenantId: "another", policy }],
    [`me/sharing/preferences?workspaceId=${id}&tenantId=another`, "GET", undefined],
  ] as const) {
    const refused = await send(address, as, method, body);
    expect([refused.status, (await refused.json()).code]).toEqual([400, "two_names"]);
  }
  expect((await send("me/sharing/preferences", as, "PUT", "{")).status).toBe(400);
  expect((await send("me/sharing/preferences", as, "PUT", [])).status).toBe(400);
});

it("never touches an artifact's own data", async () => {
  const as = await member(), capabilities = { db: {} };
  const { site } = await createSite({ mode: "folder", files: folderFiles({ "index.html": "<h1>Quays</h1>" }), capabilities }, { ownerId: as.id });
  const data = { siteId: "quay-4", tenants: ["north"], sites: { tenantId: 1 } };
  const written = await send(`artifacts/${site.slug}/data/write`, as, "POST", { action: "set", path: "quays/four", data });
  expect(written.status, await written.clone().text()).toBe(200);
  const read = await send(`artifacts/${site.slug}/data/read`, as, "POST", { action: "get", path: "quays/four" });
  expect((await read.json()).document.data).toEqual(data);
});

it("lets a later server name the artifact in a comment's scope too", async () => {
  const scope = { siteId: "a1", versionId: "v1", entry: { kind: "main" } };
  const answer = { slug: "plan", title: "Plan", scope: { ...scope, artifactId: "a1" }, filePath: "index.html", packagePaths: false, threadId: "t1", messageId: "m1" };
  const client = createArtifactClient({ baseUrl: "https://reslope.example.test", fetch: (async () => Response.json(answer)) as unknown as typeof fetch });
  expect(await client.notificationTarget("n1")).toEqual({ ...answer, scope });
});
