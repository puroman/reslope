import { beforeEach, describe, expect, it } from "vitest";
import { translatorFor } from "@reslope/contracts/i18n";
import { pickedFiles, type Picked } from "@reslope/ui/upload/core/files";
import { createUploads, type Published, type Upload } from "@reslope/ui/upload/core/publish";
import { uploadBrowser } from "@reslope/ui/upload/browser-uploads";
import { uploadApi } from "./fixtures/upload-api";

const api = uploadApi();
let request: typeof fetch;
beforeEach(() => { api.reset(); request = api.visitor(); });

const files = (contents: Record<string, string>) =>
  Object.entries(contents).map(([path, text]) => ({ path, file: new File([text], path.split("/").pop()!, { lastModified: 1 }) }));
const page = (text = "One") => pickedFiles([new File([`<title>${text}</title>`], "page.html", { lastModified: 1 })]);
const large = () => page("Large" + " ".repeat(21 * 1024 * 1024));
const folder = (contents: Record<string, string>, site?: true): Picked => ({ files: files(contents), folder: { directories: [], site } });
const site = (contents: Record<string, string>) => folder(contents, true);
const votes = { db: { rules: [{ path: "votes", write: "admin" }] } };

async function publish(upload: Upload): Promise<Published> {
  const done = await createUploads({ ...uploadBrowser(request), wait: async () => {} }, translatorFor("en")).publish(upload);
  if (done && "slug" in done) return done;
  await api.publishedTitles();
  return (await (await request(`/api/v1/uploads/${done!.job}`)).json()).result;
}
async function newest(slug: string) {
  const { versions: [version] } = await (await request(`/api/v1/artifacts/${slug}/versions`)).json();
  return version;
}
const next = async (before: Published, upload: Upload) => {
  await publish({ ...upload, version: { slug: before.slug, expected: before.versionId } });
  return newest(before.slug);
};

describe("capabilities that are sent with an upload", () => {
  it.each([["a page", page], ["a large page", large], ["a folder", () => folder({ "a.txt": "a" })]])("belong to the new artifact and to each version of %s", async (_name, content) => {
    const first = await publish({ content: content(), capabilities: votes });
    expect((await newest(first.slug)).capabilities).toEqual(votes);
    const second = await next(first, { content: content(), capabilities: {} });
    expect([second.number, second.capabilities]).toEqual([2, {}]);
  });

  it("stay as they are in a version that names none", async () => {
    const first = await publish({ content: page(), capabilities: votes });
    const second = await next(first, { content: page("Two") });
    expect([second.number, second.capabilities]).toEqual([2, votes]);
  });
});

describe("a folder that is a site", () => {
  it.each([
    ["several files", { "index.html": "<title>S</title>", "js/a.js": "1" }, "index.html"],
    ["one page", { "index.html": "<title>S</title>" }, "index.html"],
    ["a first page of another name", { "start.html": "<title>S</title>", "a.js": "1" }, "start.html"],
  ])("opens at its own first page, with %s", async (_name, contents, entry) => {
    const first = await publish({ content: site(contents) });
    const artifact = await (await request(`/api/v1/artifacts/${first.slug}`)).json();
    expect(artifact).toMatchObject({ kind: "folder" });
    const before = await newest(first.slug);
    expect(before).toMatchObject({ entry, fileCount: Object.keys(contents).length });
    expect(before).not.toHaveProperty("packageMeta");
    expect(await next(first, { content: site({ ...contents, "b.js": "2" }) })).toMatchObject({ entry, number: 2, fileCount: Object.keys(contents).length + 1 });
  });
});
