import { expect, it } from "vitest";
import { rbacQuery } from "@/lib/db";
import { routes } from "../apps/api/src/http/listener";
import { home, member, separateAccounts, type Member } from "./fixtures/agent-account";

separateAccounts();

type Headers = Record<string, string>;
const send = async (method: string, path: string, headers: Headers = {}, body?: unknown) => {
  const reply = await routes("", new AbortController().signal).request(home + path, {
    method, headers: { origin: home, "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: reply.status, type: reply.headers.get("content-type"), cache: reply.headers.get("cache-control"), text: await reply.text() };
};
async function call(user: Member, method: string, path: string, body?: unknown) {
  const { status, text } = await send(method, path, user.headers, body);
  expect(status, `${method} ${path}`).toBeLessThan(300);
  return JSON.parse(text);
}
async function publish(owner: Member, visibility = "private") {
  const { slug } = await call(owner, "POST", "/api/v1/artifacts", { mode: "paste", title: "Survey", html: "<title>Survey</title><p>Harbour depths</p>" });
  await call(owner, "PUT", `/api/v1/artifacts/${slug}/sharing`, { visibility });
  return slug as string;
}
const takeDown = (slug: string) => rbacQuery("UPDATE sites SET taken_down_at=1 WHERE slug=$1", [slug]);

const reads = {
  "the preview page": (slug: string) => `/api/preview/${slug}/`,
  "a thumbnail": (slug: string) => `/api/preview/${slug}/?thumb=1`,
  "the artifact": (slug: string) => `/api/v1/artifacts/${slug}`,
  "the reader page": (slug: string) => `/api/v1/artifacts/${slug}?view=reader&controls=reader`,
  "its text": (slug: string) => `/api/v1/artifacts/${slug}/text`,
  "a search in it": (slug: string) => `/api/v1/artifacts/${slug}/grep?q=Harbour`,
  "the export": (slug: string) => `/api/v1/artifacts/${slug}/export`,
  "the download": (slug: string) => `/api/v1/artifacts/${slug}/download`,
};

for (const [name, path] of Object.entries(reads)) {
  it(name + " says that an artifact was taken down only to people who could open it", async () => {
    const [owner, reader] = [await member(), await member()];
    const [secret, team, open] = [await publish(owner), await publish(owner, "team"), await publish(owner, "public")];
    for (const slug of [secret, team, open]) {
      expect((await send("GET", path(slug), owner.headers)).status).toBe(200);
      await takeDown(slug);
      expect((await send("GET", path(slug), owner.headers)).status).toBe(200);
    }
    const unknown = await send("GET", path("missing"));
    expect(unknown.status).toBe(404);
    for (const headers of [reader.headers, {}, { "x-edit-token": "wrong" }] as Headers[]) expect(await send("GET", path(secret), headers)).toEqual(unknown);
    expect(await send("GET", path(team))).toEqual(unknown);
    for (const [slug, headers] of [[team, reader.headers], [open, reader.headers], [open, {}]] as [string, Headers][]) {
      expect((await send("GET", path(slug), headers)).status).toBe(410);
    }
  });
}

it.each(Object.entries(reads))("%s says it also to those who could open it because everyone may", async (_, path) => {
  const [owner, reader] = [await member(), await member()], slug = await publish(owner);
  const [{ id }] = await rbacQuery("SELECT id FROM sites WHERE slug=$1", [slug]);
  await call(owner, "POST", "/api/v1/authorization/bindings", { resource: { type: "site", id }, subject: { type: "everyone" }, roleId: "viewer" });
  const answers = async () => [(await send("GET", path(slug), reader.headers)).status, (await send("GET", path(slug))).status];
  expect(await answers()).toEqual([200, 200]);
  await takeDown(slug);
  expect(await answers()).toEqual([410, 410]);
});

const address = (slug: string) => `/api/v1/artifacts/${slug}/preview-address`;
it.each([reads["the preview page"], address])("a disabled account gets the same answer for a private and an unknown artifact: %s", async path => {
  const [owner, reader] = [await member(), await member()], slug = await publish(owner);
  await rbacQuery("UPDATE users SET disabled_at=1 WHERE id=$1", [reader.id]);
  expect(await send("GET", path(slug), reader.headers)).toEqual(await send("GET", path("missing"), reader.headers));
});

it("a share link no longer tells that its artifact was taken down", async () => {
  const owner = await member(), slug = await publish(owner);
  const { token } = await call(owner, "POST", `/api/v1/artifacts/${slug}/shares`, { policy: "public" });
  const path = reads["the artifact"], link = { "x-artifact-share": token };
  expect((await send("GET", path(slug), link)).status).toBe(200);
  await takeDown(slug);
  expect(await send("GET", path(slug), link)).toEqual(await send("GET", path("missing"), link));
});

it("a refused change does not tell a stranger that an artifact was taken down", async () => {
  const [owner, reader] = [await member(), await member()];
  const [secret, open] = [await publish(owner), await publish(owner, "public")];
  const rename = (slug: string, headers: Headers) => send("PATCH", "/api/v1/artifacts/" + slug, headers, { title: "Mine" });
  const others = [["DELETE", ""], ["PUT", "/lifecycle"], ["PUT", "/description"], ["PUT", "/sharing"], ["GET", "/shares"], ["GET", "/main-sharing"], ["GET", "/views"], ["GET", "/admin-activity"], ["PUT", "/official"]] as const;
  for (const slug of [secret, open]) await takeDown(slug);
  for (const headers of [reader.headers, {}] as Headers[]) {
    expect(await rename(secret, headers)).toEqual(await rename("missing", headers));
    for (const [method, path] of others) {
      const ask = (slug: string) => send(method, `/api/v1/artifacts/${slug}${path}`, headers, method === "GET" ? undefined : {});
      expect(await ask(secret), method + path).toEqual(await ask("missing"));
    }
    expect((await rename(open, headers)).status).toBe(403);
  }
  expect((await rename(secret, owner.headers)).status).toBe(403);
});
