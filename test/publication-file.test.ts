import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { publicationRoutes } from "../apps/api/src/http/publication-routes";
import { getSiteBySlug } from "@/lib/db-sites";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { getStorage } from "@/lib/storage";

const token = "publication-file-test-token", address = "http://localhost/api/v1/publications";
const app = publicationRoutes(new AbortController().signal);
const headers = (key?: string) => ({ authorization: `Bearer ${token}`, ...(key && { "idempotency-key": key }) });
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

beforeEach(() => {
  __resetRateLimitForTests();
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", token);
});
afterEach(() => vi.unstubAllEnvs());

function send(publication: object | string, files: File[], key?: string) {
  const body = new FormData();
  body.set("publication", typeof publication === "string" ? publication : JSON.stringify(publication));
  for (const file of files) body.append("file", file);
  return app.fetch(new Request(address, { method: "POST", headers: headers(key), body }));
}
const office = (size: number) => new Uint8Array(Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), randomBytes(size)]));
const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const json = (body: object, key?: string) => app.fetch(new Request(address, {
  method: "POST", headers: { ...headers(key), "content-type": "application/json" }, body: JSON.stringify(body),
}));

it("takes a file that is too large for JSON, with everything a publication can say", async () => {
  const bytes = office(22 * 1024 * 1024), about = { title: "План", visibility: "private", tags: ["trips"], description: "Three days" };
  expect((await json({ ...about, files: [{ path: "план.docx", encoding: "base64", content: base64(bytes) }] })).status).toBe(413);
  const answer = await send(about, [new File([bytes], "план.docx")]);
  const result = await answer.json();
  expect(answer.status, JSON.stringify(result)).toBe(200);
  const site = (await getSiteBySlug(result.slug))!;
  expect(site).toMatchObject({ title: "План", visibility: "private", kind: "document" });
  const stored = await getStorage("website").read(site.id, site.currentVersionId, "original/план.docx");
  expect(digest(stored)).toBe(digest(bytes));
});

it("knows a repeated publication, also when it came as JSON before", async () => {
  const bytes = office(100), about = { title: "Notes", visibility: "private" }, key = "publication-file-key";
  const first = await (await json({ ...about, files: [{ path: "notes.docx", encoding: "base64", content: base64(bytes) }] }, key)).json();
  const again = await (await send(about, [new File([bytes], "notes.docx")], key)).json();
  expect(again).toMatchObject({ slug: first.slug, versionId: first.versionId });
  expect((await send(about, [new File([office(100)], "notes.docx")], key)).status).toBe(409);
});

it.each([
  ["no file", {}, 0], ["two files", {}, 2], ["another source beside the file", { html: "<h1>Hi</h1>" }, 1],
  ["files in the JSON", { files: [{ path: "a.html", content: "a" }] }, 1], ["broken JSON", "{", 1], ["an unknown field", { audience: "all" }, 1],
])("refuses a form with %s", async (_, publication, count) => {
  const files = Array.from({ length: count }, (_, i) => new File(["<h1>Hi</h1>"], `page${i}.html`));
  expect((await send(publication, files)).status).toBe(400);
});
