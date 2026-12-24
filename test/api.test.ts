import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as list, POST as publish } from "@/lib/application/site-collection";
import { DELETE as remove, GET as source } from "@/lib/application/site";
import { POST as edit } from "@/lib/application/edit";
import { GET as preview } from "@/lib/application/preview-file";
import { makeZip } from "./helpers";

const collection = "http://test.local/api/v1/artifacts";
const local = "http://x/";
const context = (slug: string) => ({ params: Promise.resolve({ slug }) });
const editor = (token: string) => ({ "x-edit-token": token });
const item = (slug: string) => local + "api/v1/artifacts/" + slug;

function post(url: string, input: unknown, headers: Record<string, string> = {}) {
  return new Request(url, {
    method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(input),
  });
}

async function ok(pending: Promise<Response>) {
  const response = await pending;
  expect(response.status).toBe(200);
  return response.json();
}

function paste(html: string, title?: string) {
  return ok(publish(post(collection, { mode: "paste", html, title })));
}

function folder(files: Record<string, string>) {
  const entries = Object.entries(files).map(([path, content]) => ({ path, content }));
  return ok(publish(post(collection, { mode: "folder", files: entries })));
}

function multipart(mode: string, populate?: (form: FormData) => void) {
  const body = new FormData();
  body.set("mode", mode);
  populate?.(body);
  return publish(new Request(collection, { method: "POST", headers: {}, body }));
}

async function read(slug: string, path?: string[], url = local) {
  const response = await preview(new Request(url), { params: Promise.resolve({ slug, path }) });
  expect(response.status).toBe(200);
  return response.text();
}

describe("How a submitted document becomes a publication", () => {
  it("uses the pasted document title and returns its reader URL", async () => {
    const page = await paste("<html><head><title>Pasted</title></head><body>hi</body></html>");
    expect(page.slug).toBeTruthy();
    expect(page.versionId).toBeTruthy();
    expect(page).toMatchObject({ url: "/s/" + page.slug, title: "Pasted", kind: "single" });
  });

  it("keeps links to a sibling and a nested script in a JSON folder", async () => {
    const page = await folder({
      "index.html": "<html><head><title>Home</title></head><body><a href='about.html'>about</a></body></html>",
      "about.html": "<html><head></head><body>about page</body></html>",
      "assets/app.js": "console.log('nested')",
    });
    expect(page.kind).toBe("folder");
    expect(await read(page.slug, undefined, `http://test.local/api/preview/${page.slug}/`)).toContain("about.html");
    expect(await read(page.slug, ["about.html"])).toContain("about page");
    expect(await read(page.slug, ["assets", "app.js"])).toContain("nested");
  });

  it("unwraps the single enclosing directory in a base64 zip", async () => {
    const bytes = makeZip({
      "bundle/index.html": "<html><head><title>Zipped</title></head><body>z</body></html>",
      "bundle/app.css": "body{}",
    });
    const page = await ok(publish(post(collection, { mode: "zip", base64: Buffer.from(bytes).toString("base64") })));
    expect(page).toMatchObject({ kind: "folder", title: "Zipped" });
    expect(await read(page.slug, ["app.css"])).toBe("body{}");
  });

  it("reads the title from an uploaded HTML file", async () => {
    const html = "<html><head><title>Landing</title></head><body>x</body></html>";
    const page = await ok(multipart("file", form => form.set("file", new File([html], "landing.html", { type: "text/html" }))));
    expect(page).toMatchObject({ title: "Landing", kind: "single" });
  });

  it("uses file names when the multipart folder has no separate paths", async () => {
    const page = await ok(multipart("folder", form => {
      const html = "<html><head><title>MP</title></head><body><a href='sub/page.html'>x</a></body></html>";
      form.append("files", new File([html], "index.html"));
      form.append("files", new File(["<h1>sub</h1>"], "sub/page.html"));
    }));
    expect(page.kind).toBe("folder");
    expect(await read(page.slug, ["sub", "page.html"])).toContain("sub");
  });

  it("prefers a supplied path over the multipart name blob", async () => {
    const page = await ok(multipart("folder", form => {
      form.append("files", new File(["<html><head><title>P</title></head><body>root</body></html>"], "blob"));
      form.append("paths", "index.html");
    }));
    expect(await read(page.slug)).toContain("root");
  });

  it("explains the HTML requirement for a standalone script", async () => {
    const response = await publish(post(collection, { mode: "file", filename: "app.js", content: "alert(1)" }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/\.html/);
  });

  it("rejects an unknown multipart mode", async () => {
    expect((await multipart("nope")).status).toBe(400);
  });

  it("rejects a plain text request", async () => {
    const request = new Request(collection, { method: "POST", headers: { "content-type": "text/plain" }, body: "x" });
    expect((await publish(request)).status).toBe(400);
  });
});

describe("Finding a publication and its editable source", () => {
  it("puts a new page first with its title, entry and version count", async () => {
    const page = await paste("<html><head><title>ListA</title></head><body>a</body></html>", "ListA");
    const { sites } = await ok(list());
    const row = sites.find((site: { slug: string }) => site.slug === page.slug);
    expect(row).toMatchObject({ title: "ListA", kind: "single", entry: "index.html", versionCount: 1 });
    expect(sites[0].slug).toBe(page.slug);
  });

  it("opens the entry when an editor names no file", async () => {
    const { slug, editToken } = await paste("<html><head><title>V</title></head><body>editable</body></html>");
    const request = new Request(item(slug), { headers: editor(editToken) });
    const result = await ok(source(request, context(slug)));
    expect(result).toMatchObject({ kind: "single", file: "index.html" });
    expect(result.files).toEqual(["index.html"]);
    expect(result.content).toContain("editable");
  });

  it("selects the requested file and reports a missing sibling", async () => {
    const { slug, editToken } = await folder({ "index.html": "<title>F</title>", "about.html": "<h1>about-src</h1>" });
    const get = (name: string) => source(new Request(item(slug) + "?file=" + name, { headers: editor(editToken) }), context(slug));
    const page = await ok(get("about.html"));
    expect(page.file).toBe("about.html");
    expect(page.content).toContain("about-src");
    expect((await get("nope.html")).status).toBe(404);
  });

  it("reports an unknown slug without requiring an edit token", async () => {
    expect((await source(new Request("http://x/api/v1/artifacts/nope"), context("nope"))).status).toBe(404);
  });
});

describe("Publishing a change", () => {
  it("a replacement document gets a version at the same URL", async () => {
    const { slug, editToken } = await paste("<html><head><title>E</title></head><body>one</body></html>");
    const content = "<html><head><title>E</title></head><body>two</body></html>";
    const result = await ok(edit(post(item(slug) + "/edit", { content }, editor(editToken)), context(slug)));
    expect(result.url).toBe("/s/" + slug);
    expect(result.kind).toBe("single");
    expect(result.versionId).toBeTruthy();
    expect(await read(slug)).toContain("two");
  });

  it("writes to the selected path in a folder", async () => {
    const { slug, editToken } = await folder({ "index.html": "<title>Fld</title>", "a.html": "v1" });
    const request = post(local, { path: "a.html", content: "v2" }, editor(editToken));
    expect((await edit(request, context(slug))).status).toBe(200);
    expect(await read(slug, ["a.html"])).toContain("v2");
  });

  it("requires a path even when a folder has only one file", async () => {
    const { slug, editToken } = await folder({ "index.html": "<title>W</title>" });
    expect((await edit(post(local, { content: "x" }, editor(editToken)), context(slug))).status).toBe(400);
  });

  it("cannot edit an unknown publication", async () => {
    expect((await edit(post(local, { content: "x" }), context("nope"))).status).toBe(404);
  });
});

function erase(slug: string, headers?: Record<string, string>) {
  const init = headers ? { method: "DELETE", headers } : { method: "DELETE" };
  return remove(new Request(local, init), context(slug));
}

describe("After deletion", () => {
  async function followDeletedLink() {
    const { slug, editToken } = await paste("<html><head><title>D</title></head><body>bye</body></html>");
    const result = await ok(erase(slug, editor(editToken)));
    expect(result).toMatchObject({ slug, deleted: true });
    const response = await preview(new Request(local), { params: Promise.resolve({ slug, path: undefined }) });
    expect(response.status).toBe(404);
    return slug;
  }

  it("the reader link no longer opens", async () => {
    await followDeletedLink();
  });

  it("a second delete after following the link returns 404 even without the token", async () => {
    const slug = await followDeletedLink();
    expect((await erase(slug)).status).toBe(404);
  });
});

describe("Turning on the publish token after creating a site", () => {
  const bearer = { authorization: "Bearer s3cret" };
  const page = { mode: "paste", html: "<body>y</body>" };

  async function enableToken() {
    const original = await paste("<html><head><title>Auth</title></head><body>x</body></html>");
    vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "s3cret");
    return original.slug as string;
  }
  afterEach(() => { vi.unstubAllEnvs(); });

  it("creation needs the bearer token", async () => {
    await enableToken();
    expect((await publish(post(collection, page))).status).toBe(401);
  });

  it("an edit without a site token is forbidden", async () => {
    const slug = await enableToken();
    expect((await edit(post(local, { content: "z" }), context(slug))).status).toBe(403);
  });

  it("an unauthenticated delete is forbidden", async () => {
    const slug = await enableToken();
    expect((await erase(slug)).status).toBe(403);
  });

  it("listing stays open and the administrator can still delete the original", async () => {
    const slug = await enableToken();
    expect((await publish(post(collection, page))).status).toBe(401);
    expect((await publish(post(collection, page, bearer))).status).toBe(200);
    expect((await list()).status).toBe(200);
    expect((await edit(post(local, { content: "z" }), context(slug))).status).toBe(403);
    expect((await erase(slug)).status).toBe(403);
    expect((await erase(slug, bearer)).status).toBe(200);
  });
});
