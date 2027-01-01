import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, it, vi } from "vitest";
import { rbacQuery } from "@/lib/db";
import { GET as mcpGet, POST as mcp } from "@/lib/mcp/transport";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { routes } from "../apps/api/src/http/listener";
import { personalToken } from "./fixtures/administration";
import { home, member, separateAccounts } from "./fixtures/agent-account";

separateAccounts();

type Headers = Record<string, string>;
const app = routes("", new AbortController().signal);
/** Every route of one artifact, also those that are added later. */
const all = [...new Set(app.routes.filter(({ path, method }) => /\/:slug(\/|$)/.test(path) && !["ALL", "OPTIONS"].includes(method)).map(({ method, path }) => method + " " + path))];
const parts: Headers = { threadId: "thread", messageId: "message", id: "image", shareId: "share", name: "sales" };

async function send(method: string, path: string, headers: Headers, body?: unknown) {
  __resetRateLimitForTests();
  const reply = await app.request(home + path, {
    method, headers: { origin: home, ...(!(body instanceof FormData) && { "content-type": "application/json" }), ...headers }, body: method === "GET" ? undefined : body instanceof FormData ? body : JSON.stringify(body ?? {}),
  });
  return { status: reply.status, type: reply.headers.get("content-type"), cache: reply.headers.get("cache-control"), text: await reply.text() };
}

/** A body that gets past the check of its form, so that the answer is about the artifact. */
function bodyOf(route: string, siteId: string, versionId: string, readerId: string) {
  const message = { clientRequestId: crypto.randomUUID(), body: "Depth?" }, expectedRevision = 1, declarationHash = "0".repeat(64);
  const scope = { siteId, versionId, entry: { kind: "main" } }, image = new FormData();
  image.set("file", new File(["image"], "chart.png", { type: "image/png" }));
  image.set("scope", JSON.stringify(scope));
  const known: Record<string, unknown> = {
    "POST app-access": { email: "friend@example.org" }, "DELETE app-access": { inviteId: "invite_1" },
    "POST actions/run": { name: "getProgress" }, "POST data/personal": { action: "review" },
    "POST comments": { ...message, scope, anchor: { schemaVersion: 1, kind: "document", filePath: "index.html" } },
    "POST comments/:threadId/messages": message,
    "POST comments/:threadId/subscription": { following: true },
    "POST comments/attachments": image, "POST comments/unread": { versionId, readerId },
    "PATCH comments/:threadId/status": { expectedRevision, status: "resolved" },
    "PATCH comments/:threadId/result": { expectedRevision, versionId: null },
    "PATCH comments/:threadId/messages/:messageId": { expectedRevision, body: "Depth" },
    "DELETE comments/:threadId/messages/:messageId": { expectedRevision },
    "PUT comments/:threadId/messages/:messageId/reactions": { emoji: "👍", reacted: true },
    "PATCH comment-settings": { mainPolicy: "off" }, "PUT likes": { liked: true }, "PATCH fork": { allowCopy: true },
    "PUT tags": { tags: ["mine"] }, "PUT description": { description: "Mine" }, "POST rollback": { versionId }, "POST ownership": { email: "me@example.org" },
    "POST versions": { mode: "paste", html: "<p>Mine</p>" }, "POST edit": { content: "<p>Mine</p>" }, "PUT sharing": { visibility: "public" },
    "POST connectors/:name/approve": { declarationHash }, "POST connectors/:name/google": { declarationHash }, "POST connectors/:name/linear": { declarationHash },
    "PUT connectors/:name/secret": { declarationHash, key: "k".repeat(20) },
  };
  return known[route.replace("/api/v1/artifacts/:slug/", "")];
}

it("answers a private artifact like an unknown address, on every route", async () => {
  vi.stubEnv("RESLOPE_CREATE_POLICY", "open");
  expect(all.length).toBeGreaterThan(100);
  const [owner, reader, disabled] = [await member(), await member(), await member()];
  const { slug } = JSON.parse((await send("POST", "/api/v1/artifacts", owner.headers, { mode: "paste", title: "Survey", html: "<p>Depths</p>" })).text);
  await send("PUT", `/api/v1/artifacts/${slug}/sharing`, owner.headers, { visibility: "private" });
  const [{ id, current_version_id: version }] = await rbacQuery("SELECT id, current_version_id FROM sites WHERE slug=$1", [slug]);
  await rbacQuery("UPDATE users SET disabled_at=1 WHERE id=$1", [disabled.id]);
  const people: Record<string, Headers> = {
    "a stranger": reader.headers, "nobody signed in": {}, "a disabled account": disabled.headers, "a wrong edit token": { "x-edit-token": "wrong" },
    "a wrong link": { ...reader.headers, "x-artifact-share": "wrong" }, "a repeatable request": { ...reader.headers, "idempotency-key": "repeat-0123456789" },
    "a token": await personalToken(reader.id),
  };
  const different: string[] = [], refused: string[] = [];
  const choices = /comments(\/(overview|permissions|mentions|unread|agent-list|aggregate))?$/;
  const asked = [...all.map(route => [route, "?versionId=" + version]), ...all.filter(route => choices.test(route)).map(route => [route, `?versionId=${version}&shareId=share`])];
  for (const [who, headers] of Object.entries(people)) for (const [route, query] of asked) {
    const [method, pattern] = route.split(" ");
    const ask = async (name: string) => {
      const path = pattern.replace(/\/\*$/, "/").replace(/:(\w+)(\{[^}]*\})?/g, (_, part) => part === "slug" ? name : parts[part]);
      const answer = await send(method, path + (method === "GET" && choices.test(path) ? query : ""), headers, bodyOf(route, String(id), String(version), reader.id));
      return JSON.stringify(answer).replaceAll(name, "<slug>");
    };
    const [secret, unknown] = [await ask(slug), await ask("missing-one")];
    if (secret.startsWith('{"status":400')) refused.push(`${who}: ${route} ${secret}`);
    if (secret !== unknown) different.push(`${who}: ${route}${query}\n  private ${secret}\n  unknown ${unknown}`);
  }
  for (const accountId of [reader.id, owner.id]) {
    const leave = (name: string) => send("DELETE", "/api/v1/artifacts/" + name + "/app-access", reader.headers, { accountId });
    expect(await leave(slug)).toEqual(await leave("missing-one"));
  }
  expect(refused.join("\n"), "requests that say nothing about the artifact").toBe("");
  expect(different.join("\n")).toBe("");
}, 60_000);

it("still tells people who can read an artifact that they may not change it, and hides a private one when an upload names it", async () => {
  vi.stubEnv("RESLOPE_CREATE_POLICY", "open");
  const owner = await member();
  const { slug } = JSON.parse((await send("POST", "/api/v1/artifacts", owner.headers, { mode: "paste", title: "Survey", html: "<p>Depths</p>" })).text);
  const share = (visibility: string) => send("PUT", `/api/v1/artifacts/${slug}/sharing`, owner.headers, { visibility });
  const upload = (name: string) => send("POST", "/api/v1/uploads", {}, { slug: name, package: { source: "folder" } });
  await share("public");
  for (const [method, path] of [["POST", "edit"], ["POST", "versions"], ["POST", "rollback"], ["POST", "ownership"], ["PUT", "tags"], ["DELETE", "preview"]]) {
    expect((await send(method, `/api/v1/artifacts/${slug}/${path}`, {})).status, path).toBe(403);
  }
  expect((await upload(slug)).status).toBe(403);
  await share("private");
  expect(await upload(slug)).toEqual(await upload("missing"));
});

it("answers a private artifact like an unknown address, in every tool for agents", async ({ onTestFinished }) => {
  const [owner, reader] = [await member(), await member()], headers = await personalToken(reader.id);
  const { slug } = JSON.parse((await send("POST", "/api/v1/artifacts", await personalToken(owner.id), { mode: "paste", title: "Survey", html: "<p>Depths</p>" })).text);
  await send("PUT", `/api/v1/artifacts/${slug}/sharing`, owner.headers, { visibility: "private" });
  const client = new Client({ name: "stranger", version: "1" });
  onTestFinished(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(new URL(home + "/mcp"), { requestInit: { headers }, fetch: async (url, options) => {
    __resetRateLimitForTests();
    const request = new Request(url, options);
    return request.method === "POST" ? mcp(request) : mcpGet();
  } }));
  type Field = { type?: string; enum?: string[] };
  const example = ({ type, enum: values }: Field = {}) => values?.[0] ?? (type === "integer" || type === "number" ? 1 : type === "boolean" ? true : type === "array" ? [] : "x");
  const tools = (await client.listTools()).tools.filter(tool => tool.inputSchema.properties?.slug);
  expect(tools.length).toBeGreaterThan(20);
  for (const { name, inputSchema: { properties = {}, required = [] } } of tools) {
    const fields = Object.keys(properties).filter(field => !["slug", "operation_key"].includes(field)), needed = fields.filter(field => required.includes(field));
    for (const chosen of [needed, ...fields.map(field => [...new Set([...needed, field])])]) {
      const rest = Object.fromEntries(chosen.map(field => [field, example(properties[field] as Field)]));
      const ask = async (slug: string) => JSON.stringify(await client.callTool({ name, arguments: { slug, ...rest } })).replaceAll(slug, "<slug>");
      expect(await ask(slug), `${name} ${JSON.stringify(rest)}`).toBe(await ask("missing-one"));
    }
  }
}, 60_000);

it("keeps the answers of a discussion for a person who comes back through a link", async () => {
  vi.stubEnv("RESLOPE_CREATE_POLICY", "open");
  const [owner, reader] = [await member(), await member()], message = { body: "Depth?", bodyFormat: "plain" };
  const made = async (reply: Promise<{ text: string }>) => JSON.parse((await reply).text);
  const { slug } = await made(send("POST", "/api/v1/artifacts", owner.headers, { mode: "paste", title: "Survey", html: "<p>Depths</p>" }));
  const base = `/api/v1/artifacts/${slug}`;
  await send("PUT", base + "/sharing", owner.headers, { visibility: "private" });
  const link = await made(send("POST", base + "/shares", owner.headers, { policy: "public", mode: "comment" }));
  const [{ id: siteId, current_version_id: versionId }] = await rbacQuery("SELECT id, current_version_id FROM sites WHERE slug=$1", [slug]);
  const open = (headers: Headers) => made(send("POST", base + "/comments", headers, {
    ...message, clientRequestId: crypto.randomUUID(), scope: { siteId, versionId, entry: { kind: "share", shareId: link.share.id } }, anchor: { schemaVersion: 1, kind: "document", filePath: "index.html" },
  }));
  const { thread } = await open({ ...owner.headers, "x-artifact-share": link.token });
  const resolve = () => send("PATCH", `${base}/comments/${thread.id}/status`, reader.headers, { expectedRevision: thread.revision, status: "resolved" });
  expect((await resolve()).text).toContain("Site not found");
  await open({ ...reader.headers, "x-artifact-share": link.token });
  expect((await send("GET", `${base}/comments/${thread.id}`, reader.headers)).status).toBe(200);
  expect(await resolve()).toMatchObject({ status: 403 });
});
