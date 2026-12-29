import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import test from "node:test";
import { frameOf } from "../../../apps/web/test/chromium.mts";
import { buildCommentPdf } from "../../fixtures/comment-pdf.ts";
import { openPage, signInAs, startClientHarness } from "./fixture.mts";

const pdf = Buffer.from(buildCommentPdf(4)), line = "Page 3 of 4", shots = process.env.PDF_COMMENT_SHOTS;

test("a comment on a line of a PDF keeps its place, in a PDF beside a page and in a document", { timeout: 180_000 }, async t => {
  if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires isolated artifacts");
  // Stands in for the converter of Office files.
  const converter = createServer((request, response) => { request.resume().on("end", () => response.end(pdf)); });
  await once(converter.listen(0, "127.0.0.1"), "listening");
  t.after(() => { converter.close(); });
  const { browser, publicUrl } = await startClientHarness(t, "", { gotenbergUrl: `http://127.0.0.1:${(converter.address() as AddressInfo).port}` });
  const page = await browser.newPage();
  page.setDefaultTimeout(12_000);
  await page.setViewport({ width: 1440, height: 900 });
  await signInAs(page, publicUrl, "owner");

  const send = (kind: string) => page.evaluate(async (kind, content) => {
    const send = async (method: string, path: string, body: BodyInit) => {
      const response = await fetch("/api/v1" + path, { method, body, headers: typeof body === "string" ? { "content-type": "application/json" } : {} });
      if (!response.ok) throw Error(`${path}: ${response.status} ${await response.text()}`);
      return response.json();
    };
    const pdf = new Blob([Uint8Array.from(atob(content), char => char.charCodeAt(0))]);
    if (kind === "package" || kind === "website") {
      const { versionId } = await send("POST", "/uploads", kind === "package" ? '{"package":{"source":"folder"}}' : '{"title":"Site"}');
      await send("PUT", `/uploads/${versionId}/files/index.html`, new Blob(['<h1>Files</h1><a href="trip/Field%20log.pdf">Log</a>']));
      await send("PUT", `/uploads/${versionId}/files/trip/Field%20log.pdf`, pdf);
      return (await send("POST", `/uploads/${versionId}/commit`, "{}")).slug as string;
    }
    const form = new FormData();
    form.set("mode", "file");
    form.set("file", new File([kind === "report.pdf" ? pdf : new Blob(["PK\x03\x04 word/document.xml"])], kind));
    return (await send("POST", "/artifacts", form)).slug as string;
  }, kind, pdf.toString("base64"));
  const inside = async () => frameOf(await page.waitForSelector("iframe.fs-frame"));

  for (const kind of ["package", "website", "report.pdf", "plan.docx"]) {
    const linked = kind === "package" || kind === "website", slug = await send(kind), reader = `${publicUrl}/s/${slug}`;
    /** The third page is on screen with the marker of the comment on it, and nothing says that the place is lost. */
    const inPlace = async (id: string, step: string) => {
      const pinned = page.waitForSelector(`[data-pin="${id}"]`, { visible: true }).catch(() => null);
      const seen = await pinned && await (await inside()).waitForFunction(() => {
        const box = document.querySelector('canvas.pg[data-page="3"]')?.getBoundingClientRect();
        return box && box.top < innerHeight && box.bottom > 0;
      }, { timeout: 5000 }).catch(() => null);
      if (shots) await page.screenshot({ path: join(shots, `${kind}-${step.replaceAll(" ", "-")}.png`) as `${string}.png` });
      const notices = await page.$$eval(".comment-error, .comment-inline-notice", nodes => nodes.map(node => node.textContent));
      assert.ok(seen && !notices.length, `${kind}, ${step}: ${notices.join() || "the page is not on screen"}`);
    };
    const conversation = (body: string) => page.waitForFunction(body => document.querySelector<HTMLElement>(".comment-conversation")?.innerText.includes(body), {}, body);

    await openPage(page, `${reader}?comments=all`);
    if (linked) await (await (await inside()).waitForSelector("a"))!.evaluate(link => link.click());
    const frame = await inside(), body = `Is this right in ${kind}?`;
    await frame.waitForSelector('canvas.pg[data-page="3"]');
    await frame.$eval('canvas.pg[data-page="3"]', sheet => sheet.scrollIntoView({ behavior: "instant" }));
    await frame.waitForFunction(line => {
      const words = [...document.querySelectorAll(".textLayer span")].find(each => each.textContent === line);
      if (words) getSelection()!.selectAllChildren(words);
      return words;
    }, {}, line);
    await frame.locator("[data-comment-selection]").click();
    await page.locator(".place-card .comment-composer textarea").fill(body);
    const [saved] = await Promise.all([
      page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith(`/${slug}/comments`)),
      page.locator('.place-card .comment-composer button[type="submit"]').click(),
    ]);
    const { space: { versionId }, thread: { id, anchor } } = await saved.json();
    assert.deepEqual([anchor.kind, anchor.page, anchor.quote.exact], ["pdf", 3, line], kind);
    await conversation(body);
    await inPlace(id, "sent");

    await openPage(page, `${reader}?comments=all`);
    await page.locator(`.comment-panel [data-thread-id="${id}"]`).click();
    await conversation(body);
    await inPlace(id, "from the list");

    await page.goto("about:blank");
    await openPage(page, `${reader}#comment=${id}`);
    await conversation(body);
    await inPlace(id, "by its link");

    // A rollback makes a new version with the same files.
    await page.evaluate(async (slug, versionId) => {
      const response = await fetch(`/api/v1/artifacts/${slug}/rollback`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ versionId }) });
      if (!response.ok) throw Error(`Rollback: ${response.status} ${await response.text()}`);
    }, slug, versionId);
    await page.goto("about:blank");
    await openPage(page, `${reader}?comments=all#comment=${id}`);
    await conversation(body);
    await inPlace(id, "in a newer version");
    await page.locator(".comment-original-version button").click();
    await inPlace(id, "in its own version");
  }
});
