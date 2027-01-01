import { expect, it } from "vitest";
import { member } from "../remote-mcp/session";

async function publish() {
  const owner = await member("author");
  const title = "Estuary field notes";
  const { slug } = await owner.ok("publish", { title, html: "<h1>Marsh orchids</h1>", share: false });
  expect(slug).toBeTruthy();
  return { owner, slug, title };
}

it("publishes a private page, finds it in the author's library and reads it", async () => {
  const { owner, slug, title } = await publish();
  expect((await owner.ok("find")).owned).toContainEqual(expect.objectContaining({ slug, title }));
  expect((await owner.ok("read", { slug })).text).toContain("Marsh orchids");
});

it("grants and withdraws another reader's access through MCP", async () => {
  const { owner, slug } = await publish();
  const reader = await member("reader");
  expect((await owner.ok("get_visibility", { slug })).visibility).toBe("private");
  await reader.refused("read", { slug });
  await owner.ok("set_visibility", { slug, visibility: "public" });
  expect((await reader.ok("read", { slug })).text).toContain("Marsh orchids");
  await owner.ok("set_visibility", { slug, visibility: "private" });
  await reader.refused("read", { slug });
});

it("shows an empty discussion for a new publication", async () => {
  const { owner, slug } = await publish();
  expect(await owner.ok("comments_list", { slug })).toMatchObject({ slug, items: [], total: 0 });
});
