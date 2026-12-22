import { expect, it } from "vitest";
// @ts-expect-error The installed jsdom package has no declarations.
import { JSDOM } from "jsdom";
import { TEXT_MARK } from "@reslope/contracts/editor/protocol";
import { applyTextPatches, markEditableText, scanEditableText } from "@reslope/contracts/editor/text-writeback";
import { listAudit } from "@/lib/db-sites";
import { EDITOR_MARK, editorBootstrapScript } from "@/lib/editor-bootstrap";
import { injectVisualEditor } from "@/lib/preview";
import { createSite } from "@/lib/sites";
import { frame, save, upload } from "./frame-fixture";
import { folderFiles } from "./helpers";

it("emits executable JavaScript with the supplied nonce", () => {
  const nonce = "nonce_atlas";
  const script = editorBootstrapScript(nonce);
  expect(script).toContain(nonce);
  expect(script).not.toContain("__NONCE__");
  expect(() => new Function(script)).not.toThrow();
});

it("retains both bootstraps and the preview base", () => {
  const base = "/api/preview/atlas/";
  const page = injectVisualEditor("<html><head><title>Map</title></head><body>Line</body></html>", base, "nonce_line");
  expect(page).toContain(`<base href="${base}">`);
  expect(page).toContain(`<script ${EDITOR_MARK}>`);
  expect(page).toContain("data-artifact-bootstrap");
});

it("withholds the bootstrap from visitors without an edit credential", async () => {
  const site = await upload("<html><head><title>Log</title></head><body>Station</body></html>");
  const response = await frame(site.slug);
  expect(response.status).toBe(403);
  expect(await response.text()).not.toContain(EDITOR_MARK);
});

it("serves a private frame with a nonce and text marks", async () => {
  const site = await upload("<html><head><title>Log</title></head><body><p>West</p></body></html>");
  const response = await frame(site.slug, site.editToken);
  expect(response.status).toBe(200);
  expect(response.headers.get("x-reslope-editor-nonce")).toBeTruthy();
  expect(response.headers.get("cache-control")).toContain("no-store");
  const page = await response.text();
  expect(page).toContain(EDITOR_MARK);
  expect(page).toContain(`<p ${TEXT_MARK}="`);
});

it("reports the marked revision even without an explicit head", async () => {
  const site = await upload("<html><body><p>Map</p></body></html>");
  const response = await frame(site.slug, site.editToken);
  expect(response.headers.get("x-reslope-editor-version")).toBe(site.currentVersionId);
});

it("marks visible paragraphs without modifying the page script", async () => {
  const script = "const stop = 7 < 9;";
  const site = await upload(`<html><head><style>p{color:teal}</style></head><body><p>A</p><script>${script}</script></body></html>`);
  const response = await frame(site.slug, site.editToken);
  expect(response.status).toBe(200);
  const source = await response.text();
  expect(source).toContain(`<p ${TEXT_MARK}="`);
  expect(source).toContain(script);
});

it("resolves assets from the folder containing the marked entry", async () => {
  const files = folderFiles({ "index.html": "<html><body><h1>Maps</h1></body></html>", "assets/map.js": "console.log(3<4)" });
  const { site } = await createSite({ mode: "folder", files });
  const response = await frame(site.slug, site.editToken);
  expect(response.status).toBe(200);
  const source = await response.text();
  expect(source).toContain(`<h1 ${TEXT_MARK}="`);
  expect(source).toContain('<base href="/api/preview/');
});

it("refuses an empty HTML entry even if the folder contains other files", async () => {
  const files = folderFiles({ "index.html": "", "notes.txt": "Route" });
  const { site } = await createSite({ mode: "folder", files });
  const response = await frame(site.slug, site.editToken);
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ code: "empty_entry" });
});

const script = "<script>const map=3</script>";
const passage = "<p>Transfer</p>";
const doc = `<html><head></head><body>${passage}</body></html>`;
const inert = ["template", "iframe", "noscript", "xmp", "noembed", "noframes", "title", "style", "textarea"];

it.each([
  script + "\n<head></head><body>" + passage + "</body>",
  '<!doctype html>\n<!-- first -->\n<script src="route.js"></script>' + doc,
  "<!doctype html>" + doc.replace("<head>", "<head>" + script),
  "<!-- <script>ignored</script> -->" + doc.replace("</body>", script + "</body>"),
  script + "<body>" + passage + "</body>",
  ...inert.map(tag => `<!doctype html><${tag}><head></${tag}>${script}${passage}`),
  '<html x==">' + script + '<head a="">' + passage,
  "<!-->" + script + "<head><!-- -->" + passage,
])("places the editor ahead of authored scripts for %s", async source => {
  const site = await upload(source);
  const response = await frame(site.slug, site.editToken);
  expect(response.status).toBe(200);
  const { window } = new JSDOM(await response.text());
  try {
    const document: Document = window.document;
    const scripts = Array.from(document.scripts);
    const start = scripts.findIndex(item => item.hasAttribute(EDITOR_MARK));
    expect(start).toBeGreaterThanOrEqual(0);
    for (const earlier of scripts.slice(0, start)) expect(earlier.hasAttribute("data-artifact-bootstrap")).toBe(true);
    expect(document.querySelector("p")?.textContent).toBe("Transfer");
  } finally { window.close(); }
});

const original = `<!doctype html>
<html><head><style>h1{color:navy}</style></head>
<body>
  <h1>起点</h1>
  <p>线路 <b>换乘</b> 站台</p>
  <script>const open = 1 < 2;</script>
</body></html>
`;

async function revision() {
  const site = await upload(original);
  const page = await (await frame(site.slug, site.editToken)).text();
  const mark = /<h1 data-reslope-text="\w+:(\d+):1"/.exec(page);
  const el = Number(mark![1]);
  const range = scanEditableText(original).get(el)!.texts[0];
  expect(original.slice(range.start, range.end)).toBe("起点");
  const patch = { el, i: 0, before: "起点", text: "终点" };
  const result = applyTextPatches(original, [patch]);
  expect(result).toEqual({ html: original.replace("起点", "终点"), applied: [patch], skipped: [] });
  expect(markEditableText(result.html)).toContain(`<h1 ${TEXT_MARK}=":${el}:1">`);
  return { site, change: { content: result.html, method: "visual" as const } };
}

it("checks access again on a visual save and leaves no audit entry on refusal", async () => {
  const { site, change } = await revision();
  expect((await save(site.slug, change)).status).toBe(403);
  expect(await listAudit(site.id)).toHaveLength(0);
});

it("accepts a visual save for a page nobody has opened in the editor", async () => {
  const { slug, id, editToken } = await upload(original);
  const change = { content: original.replace("起点", "终点"), method: "visual" as const };
  expect((await save(slug, change)).status).toBe(403);
  expect(await listAudit(id)).toEqual([]);
  expect((await save(slug, change, editToken)).status).toBe(200);
  expect((await listAudit(id)).find(row => row.action === "edit")).toMatchObject({ method: "visual" });
  expect(await (await frame(slug, editToken)).text()).toContain("终点");
});

it("saves the marked heading after a refusal and serves the audited change", async () => {
  const { site, change } = await revision();
  expect((await save(site.slug, change)).status).toBe(403);
  expect(await listAudit(site.id)).toHaveLength(0);
  expect((await save(site.slug, change, site.editToken)).status).toBe(200);
  expect((await listAudit(site.id)).find(row => row.action === "edit")).toMatchObject({ method: "visual" });
  const again = await frame(site.slug, site.editToken);
  const source = await again.text();
  expect(source).toContain("终点");
  expect(source).not.toContain("起点");
});
