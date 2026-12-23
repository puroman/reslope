import { describe, expect, it } from "vitest";
import { PATCH } from "@/lib/application/site";
import { createSite, getSiteView, renameSite } from "@/lib/sites";

async function publish(title: string) {
  const html = `<title>${title}</title><body>x</body>`;
  return (await createSite({ mode: "paste", html })).site;
}

describe("Changing a publication title", () => {
  it("keeps the link and saves the trimmed title", async () => {
    const original = await publish("Before");
    const changed = await renameSite(original.slug, "  新标题  ");
    expect(changed).not.toBeNull();
    expect(changed).toMatchObject({ title: "新标题", slug: original.slug });
    const saved = await getSiteView(original.slug);
    expect(saved!.site.title).toBe("新标题");
    expect(saved!.version.id).toBe(original.currentVersionId);
  });

  it.each(["   ", "a".repeat(121)])("refuses %j", async title => {
    const site = await publish("X");
    await expect(renameSite(site.slug, title)).rejects.toThrow();
    expect((await getSiteView(site.slug))?.site.title).toBe("X");
  });

  it("accepts exactly 120 characters", async () => {
    const site = await publish("X");
    const title = "a".repeat(120);
    expect((await renameSite(site.slug, title))?.title).toBe(title);
  });

  it("returns null if the link does not identify a site", async () => {
    expect(await renameSite("no-such-slug", "x")).toBeNull();
  });
});

describe("Title changes over HTTP", () => {
  function change(slug: string, title: string, token?: string) {
    const headers = new Headers({ "content-type": "application/json" });
    if (token) headers.set("x-edit-token", token);
    const request = new Request("http://x/", { method: "PATCH", headers, body: JSON.stringify({ title }) });
    return PATCH(request, { params: Promise.resolve({ slug }) });
  }

  it("retains the new title and still checks permission when it is submitted again", async () => {
    const { slug, editToken } = await publish("PatchMe");
    const reply = await change(slug, "重命名后", editToken);
    expect(reply.status).toBe(200);
    expect(await reply.json()).toEqual({ slug, title: "重命名后" });
    expect((await change(slug, "   ", editToken)).status).toBe(400);
    expect((await change("nope", "whatever", editToken)).status).toBe(404);
    expect((await change(slug, "重命名后")).status).toBe(403);
    expect((await getSiteView(slug))?.site.title).toBe("重命名后");
  });

  it("a token cannot make a blank title valid", async () => {
    const { slug, editToken } = await publish("PatchMe");
    expect((await change(slug, "   ", editToken)).status).toBe(400);
  });

  it("returns 404 for an unknown slug even with a token", async () => {
    const { editToken } = await publish("PatchMe");
    expect((await change("nope", "whatever", editToken)).status).toBe(404);
  });

  it("an anonymous request without the edit token cannot rename a page", async () => {
    const { slug } = await publish("PatchMe");
    expect((await change(slug, "重命名后")).status).toBe(403);
  });
});
