import { expect, it } from "vitest";
import { member, origin } from "../remote-mcp/session";

type Member = Awaited<ReturnType<typeof member>>;
const publish = async ({ ok }: Member, title: string): Promise<string> =>
  (await ok("publish", { title, html: `<h1>${title}</h1>`, share: false })).slug;
const pinned = async ({ ok }: Member) => (await ok("pins")).slugs;

it("pins one artifact, moves its pin to the front and unpins it", async () => {
  const owner = await member("author");
  const tides = await publish(owner, "Tide tables"), birds = await publish(owner, "Wading birds");
  expect(await pinned(owner)).toEqual([]);

  expect(await owner.ok("pin", { slug: tides })).toEqual({ pinned: true, slug: tides });
  await owner.ok("pin", { slug: `${origin}/s/${birds}` });
  expect(await pinned(owner)).toEqual([birds, tides]);
  await owner.ok("pin", { slug: tides });
  expect(await pinned(owner)).toEqual([tides, birds]);

  for (let attempt = 0; attempt < 2; attempt++) expect(await owner.ok("unpin", { slug: tides })).toEqual({ pinned: false, slug: tides });
  expect(await pinned(owner)).toEqual([birds]);
  expect((await owner.ok("read", { slug: tides })).text).toContain("Tide tables");
});

it("pins several artifacts, leaving out what the account cannot open", async () => {
  const owner = await member("author"), reader = await member("reader");
  const hidden = await publish(owner, "Private survey"), map = await publish(reader, "Marsh map"), log = await publish(reader, "Field log");

  expect(await reader.ok("pin", { slugs: [map, hidden, `${origin}/s/${log}`] })).toEqual({ slugs: [map, log] });
  expect(await reader.refused("pin", { slug: hidden })).toMatchObject({ error: "Site not found" });
  expect(await pinned(reader)).toEqual([map, log]);
  expect(await pinned(owner), "Pins belong to one account").toEqual([]);

  await reader.refused("pin");
  await reader.refused("pin", { slug: map, slugs: [log] });
  expect(await pinned(reader)).toEqual([map, log]);
});
