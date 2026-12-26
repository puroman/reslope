import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CommentAnchor } from "@reslope/contracts/discussions/contracts";
import { prepareCommentEvidence } from "@/lib/comments/evidence";
import type { Site, Version } from "@/lib/types";
import { buildCommentPdf } from "./fixtures/comment-pdf";

const files = vi.hoisted(() => new Map<string, Uint8Array>());
vi.mock("@/lib/storage", async original => ({
  ...await original<typeof import("@/lib/storage")>(),
  getStorage: () => ({
    sizeOf: async (_: string, __: string, path: string) => files.get(path)?.byteLength ?? null,
    read: async (_: string, __: string, path: string) => files.get(path),
    readRange: async (_: string, __: string, path: string, first: number, last: number) =>
      ({ bytes: files.get(path)!.subarray(first, last + 1) }),
  }),
}));
afterEach(() => { files.clear(); });

const entry = "index.html";
const whole = (filePath = entry) => ({ filePath, schemaVersion: 1, kind: "document" } as const);
const element = (exact: string) => ({
  ...whole(), kind: "html", selector: "body", quote: { exact }, viewport: { width: 100, height: 100 },
} as const);
const point = { kind: "point", point: { x: .5, y: .5 } } as const;
const save = (html: string, path = entry) => files.set(path, new TextEncoder().encode(html));
function inspect(anchor: CommentAnchor, options: { paths?: string[]; foreign?: boolean; office?: boolean; unique?: boolean } = {}) {
  const site = { id: "gallery", kind: options.office ? "document" : "single" } as Site;
  const packageMeta = options.paths && { files: options.paths.map(path => ({ path })) };
  const version = { id: "print", siteId: options.foreign ? "cafe" : site.id, entry, packageMeta } as Version;
  return prepareCommentEvidence(site, version, anchor, options.unique);
}

describe("The preview determines which files can supply evidence", () => {
  it("refuses another site's publication even when the entry exists", async () => {
    save("Tour");
    await expect(inspect(whole(), { foreign: true })).rejects.toThrow(/Version/);
  });
  it("rejects a missing published file", async () => {
    await expect(inspect(whole("missing"))).rejects.toThrow("does not exist");
  });
  it.each(["../secret", ".drafts/notes.html"])("refuses website path %s", async file => {
    save("<p>Unpublished</p>", ".drafts/notes.html");
    if (file.startsWith("../")) await expect(inspect(whole(file))).rejects.toThrow();
    else await expect(inspect(whole(file))).rejects.toMatchObject({ statusCode: 400 });
  });
  it.each([false, true])("checks a hidden file against the manifest, listed %s", async listed => {
    const file = ".drafts/notes.html";
    save("<p>Unpublished</p>", file);
    const read = inspect(whole(file), { paths: listed ? [file] : [entry] });
    if (listed) await expect(read).resolves.toMatchObject({ excerpt: "Unpublished" });
    else await expect(read).rejects.toMatchObject({ statusCode: 400 });
  });
  it("does not interpret an image as a web page", async () => {
    save("<html>not an image</html>", "picture.png");
    const anchor = { ...whole("picture.png"), kind: "html", selector: "body", viewport: { width: 1, height: 1 } } as const;
    await expect(inspect(anchor)).rejects.toThrow("HTML file");
  });
  it("requires an Office selection to refer to the rendered PDF", async () => {
    save("Title");
    await expect(inspect(element("Title"), { office: true })).rejects.toThrow(/PDF/);
  });
});

describe("An image must match its advertised format", () => {
  const drawing = `<?xml version="1.0"?><!--${"generator ".repeat(150)}--><svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>`;
  const image = (filePath: string) => inspect({ ...whole(filePath), kind: "image", region: point });
  it("finds the root of a vector export past a long generator note", async () => {
    save(drawing, "export.svg");
    expect((await image("export.svg")).excerpt).toBeNull();
  });
  it.each([["export.png", drawing], ["picture.png", "<html>not an image</html>"]])("rejects misleading bytes in %s", async (path, source) => {
    save(source, path);
    await expect(image(path)).rejects.toThrow(/format/);
  });
});

describe("Quotes require support in the stored page", () => {
  it.each([
    ["<p>Read <a>the docs</a>, then <b>re</b>run.</p>", "Read the docs, then rerun."],
    ["<h1>Title</h1><p>Body</p>", "Title Body"], ["<h1>Title</h1><p>Body</p>", "TitleBody"],
    ["<p>It&rsquo;s 5&times;4 &bull; caf&eacute;</p>", "It’s 5×4 • café"],
    ["<p>Press <button>OK</button> now</p>", "Press OK now"], ["<p>Press <button>OK</button> now</p>", "Press now"],
  ])("accepts %s as %s", async (markup, quote) => {
    save(markup);
    expect((await inspect(element(quote))).excerpt).toBe(quote);
  });
  it("accepts a long passage by its beginning and its end, in this order", async () => {
    save("<p>First words</p><p>Something between</p><p>last words</p>");
    const passage = (exact: string, end: string) => inspect({ ...element(exact), quote: { exact, end } });
    expect((await passage("First words", "last words")).excerpt).toBe("First words … last words");
    expect((await passage("last words", "First words")).excerpt).toBeNull();
    expect((await passage("First words", "invented")).excerpt).toBeNull();
  });
  it("excludes script and form values and refuses a fabricated heading", async () => {
    save('<html><body><h1>Public heading</h1><script>SECRET_SCRIPT</script><form><textarea>SECRET_FORM</textarea><input value="SECRET_INPUT"></form></body></html>');
    expect((await inspect(whole())).excerpt).toBe("Public heading");
    expect((await inspect({ ...element("client invented text"), selector: "h1" })).excerpt).toBeNull();
  });
  it.each([
    "<script>SECRET</script>", "<form><textarea>SECRET</textarea><input value='SECRET'></form>",
    "<textarea>SECRET", "<select><option>SECRET", "<form><div><form></form>SECRET</div></form>",
    "<input value='> SECRET'>", "<div hidden>SECRET</div>", "<div aria-hidden='true'>SECRET</div>",
    "<p></p>",
  ])("excludes invented or private words from %s", async markup => {
    save("<p>Hi</p>" + markup);
    expect((await inspect(element("SECRET"))).excerpt).toBeNull();
    expect((await inspect(whole())).excerpt).toBe("Hi");
  });
  it("caps a summary including title and description at 2000 characters", async () => {
    save('<title>Tour</title><meta name="description" content="Guide"><main>' + "p".repeat(2200));
    expect((await inspect(whole())).excerpt).toBe("Tour Guide " + "p".repeat(1989));
  });
  it("can verify a caption fifty thousand elements deep", async () => {
    save("<div>".repeat(50_000) + "Deep");
    expect((await inspect(element("Deep"))).excerpt).toBe("Deep");
  });
});

describe("A quote that nobody selected has to stand in the page once", () => {
  const once = (html: string, quote: string) => { save(html); return inspect(element(quote), { unique: true }); };
  it.each([
    ["<p>H<sub>2</sub>O rises</p>", "H2O rises"], ["<p>Low <b>water</b>, at noon.</p>", "Low water, at noon."],
    ["<p>Read <a>the guide<svg><path/></svg></a>, then go</p>", "the guide, then"],
    ["<title>Tide table</title><h1>Tide\n table</h1>", "Tide  table"], ["<p>One.</p><p>Two.</p>", "One. Two."], ["<p>One<br>two</p>", "One two"],
    ["<div class=row><span>Tide</span><span>Low</span></div>", "Tide Low"], ["<p><b>Ti</b><i>de</i></p>", "Tide"], ["<p>if <math><mi>x</mi><mo>=</mo><mn>2</mn></math></p>", "x = 2"],
    // The words around the button are not together on the page as the reader sees them.
    ["<p>Old: Total <button>Copy</button> price today</p><p>New: Total cost tomorrow</p>", "Total cost"],
  ])("takes it from %s", async (html, quote) => {
    expect((await once(html, quote)).excerpt).toBe(quote.replace(/\s+/g, " "));
  });
  it.each([
    ["<p>Tide table</p>", "tide table"], ["<p>High water</p>", "Highwater"], ["<title>Tide</title><p>Low</p>", "Tide"], ["<p>Low</p>", " "],
    ["<button>Copy</button>", "Copy"], ["<p>Low <b>water</b>, at noon</p>", "water , at"], ["<p hidden>Low</p>", "Low"], ["<form>Low</form>", "Low"], ["<p contenteditable>Low</p>", "Low"],
  ])("finds nothing in %s for %j", async (html, quote) => {
    await expect(once(html, quote)).rejects.toMatchObject({ statusCode: 422, code: "quote_not_found", count: 0, places: [] });
  });
  it("counts each place, also where the reader joins the words around a button, and shows the first five", async () => {
    await expect(once("<p>Old: Total <button>Copy</button> cost today</p><p>New: Total cost tomorrow</p>", "Total cost"))
      .rejects.toMatchObject({ code: "quote_not_unique", count: 2, places: ["Old: Total cost today New: Total cost tomorrow", "Old: Total cost today New: Total cost tomorrow"] });
    await expect(once("<div><span>Tide</span><span>Low</span></div><p>Tide Low</p>", "Tide Low")).rejects.toMatchObject({ count: 2 });
    await expect(once("<p>aaaaaaaa</p>", "aa")).rejects.toMatchObject({ count: 7, places: Array(5).fill("aaaaaaaa") });
  });
});

describe("Evidence on the displayed PDF page", () => {
  function page(number: number, x = 0, y = 0, width = 1, height = 1) {
    return { ...whole("preview.pdf"), kind: "pdf", page: number, region: { kind: "rect", rect: { x, y, width, height } } } as const;
  }
  it("binds the original Office file to the digest of the actual rendition", async () => {
    const pdf = buildCommentPdf(2);
    files.set("preview.pdf", pdf);
    files.set("original/report.docx", new Uint8Array([1]));
    save('<script type="application/json" id="doc-config">{"file":"preview.pdf","original":"original/report.docx"}</script>');
    expect(await inspect(page(2), { office: true })).toMatchObject({
      originalFilePath: "original/report.docx", excerpt: "Page 2 of 2",
      rendition: { filePath: "preview.pdf", sha256: createHash("sha256").update(pdf).digest("hex") },
    });
  });
  it.each([["Page 2", "Page 2"], ["Page 1", "Page 2 of 2"], ["invented text", "Page 2 of 2"]])("checks %s against only page two", async (exact, expected) => {
    files.set("preview.pdf", buildCommentPdf(2));
    expect((await inspect({ ...page(2), quote: { exact } })).excerpt).toBe(expected);
  });
  it("rejects an out-of-range page", async () => {
    files.set("preview.pdf", buildCommentPdf(2));
    await expect(inspect(page(3))).rejects.toThrow(/page does not exist/);
  });
  it("rejects unreadable PDF bytes", async () => {
    save("no pages", "preview.pdf");
    await expect(inspect(page(1))).rejects.toThrow(/could not be validated/);
  });
  it.each([[0, .1, .05], [90, .8, .1], [180, .7, .8], [270, .05, .7]] as const)(
    "finds the heading only in the expected corner at %i degrees", async (angle, left, top) => {
      files.set("preview.pdf", buildCommentPdf(1, angle));
      expect((await inspect(page(1, left, top, .2, .15))).excerpt).toBe("Page 1 of 1");
      expect((await inspect(page(1, .4, .4, .2, .15))).excerpt).toBeNull();
    });
});
