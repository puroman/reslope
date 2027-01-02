import { expect, it, vi } from "vitest";
import { GET, PUT } from "@/lib/application/discussions/likes";
import { bearer, member, open, origin } from "../remote-mcp/session";

async function publish(visibility: string) {
  const owner = await member("author");
  const { slug } = await owner.ok("publish", { title: "Tide tables", html: "<h1>Spring tides</h1>", visibility });
  return { owner, slug: slug as string };
}

async function http(token: string, slug: string, liked?: boolean) {
  const request = new Request(`${origin}/api/v1/artifacts/${slug}/likes`, {
    method: liked === undefined ? "GET" : "PUT", headers: { ...bearer(token), "content-type": "application/json" },
    body: liked === undefined ? undefined : JSON.stringify({ liked }),
  });
  const reply = await (liked === undefined ? GET : PUT)(request, { params: Promise.resolve({ slug }) });
  return { status: reply.status, body: await reply.json() };
}

it("likes an artifact once, shows it to the owner and takes it back through MCP", async () => {
  const { owner, slug } = await publish("public");
  const reader = await member("reader");
  expect(await reader.ok("likes", { slug })).toMatchObject({ count: 0, liked: false, activity: [] });
  for (let attempt = 0; attempt < 2; attempt++) expect(await reader.ok("like", { slug, liked: true })).toEqual({ count: 1, liked: true });
  expect(await reader.ok("likes", { slug })).toMatchObject({ count: 1, liked: true, activity: [{ own: true }] });
  expect(await owner.ok("likes", { slug })).toMatchObject({ count: 1, liked: false, activity: [{ own: false, createdAt: expect.any(Number) }] });
  expect(await http(reader.token, slug)).toMatchObject({ status: 200, body: { count: 1, liked: true } });
  expect(await owner.ok("like", { slug, liked: true })).toEqual({ count: 2, liked: true });
  for (let attempt = 0; attempt < 2; attempt++) expect(await reader.ok("like", { slug, liked: false })).toEqual({ count: 1, liked: false });
  expect(await http(owner.token, slug)).toMatchObject({ body: { count: 1, liked: true } });
});

it("refuses likes of a private artifact exactly like the HTTP API", async () => {
  const { owner, slug } = await publish("private");
  const stranger = await member("stranger");
  for (const liked of [undefined, true, false]) {
    const { status, body } = await http(stranger.token, slug, liked);
    expect(status).toBe(404);
    expect(await stranger.refused(liked === undefined ? "likes" : "like", { slug, liked })).toEqual(body);
  }
  expect(await owner.ok("likes", { slug })).toMatchObject({ count: 0 });
});

it("lets the operator read likes but not add likes that belong to nobody", async () => {
  const { slug } = await publish("public");
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "harbour-operator");
  const operator = await open("harbour-operator");
  await operator.refused("like", { slug, liked: true });
  const likes = await operator.ok("likes", { slug });
  expect(likes).toMatchObject({ count: 0, liked: false });
  expect(likes).not.toHaveProperty("activity");
});
