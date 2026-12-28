import assert from "node:assert/strict";
import test from "node:test";
import { buildCommentPdf } from "../../fixtures/comment-pdf.ts";
import { openPage, openReaderMore, readerMenu, signInAs, startClientHarness } from "./fixture.mts";

const written = "# Tides\n\n<b>High</b> at noon & " + "very ".repeat(200) + "late.\n";
const files = { "docs/Tide table.pdf": Buffer.from(buildCommentPdf(2)), "docs/Read me.md": Buffer.from(written), "docs/plan.docx": Buffer.from("x"), ".env": Buffer.from("SECRET=1") };

for (const mount of ["", "/migration"]) {
  test(`PDF and text files open from the list of a folder at ${mount || "/"}`, { timeout: 90_000 }, async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires an isolated package");
    const { browser, publicUrl } = await startClientHarness(t, mount), page = await browser.newPage();
    page.setDefaultTimeout(15_000);
    await signInAs(page, publicUrl, "owner");
    const slug = await page.evaluate(async (base, files) => {
      const send = async (method: string, path: string, body?: BodyInit) => {
        const response = await fetch(base + "/api/v1/uploads" + path, { method, body, headers: typeof body === "string" ? { "content-type": "application/json" } : {} });
        if (!response.ok) throw Error(method + path + ": " + response.status);
        return response.json();
      };
      const { versionId } = await send("POST", "", JSON.stringify({ package: { source: "folder" } }));
      for (const [name, content] of files) {
        await send("PUT", `/${versionId}/files/${name.split("/").map(encodeURIComponent).join("/")}`, new Blob([Uint8Array.from(atob(content), char => char.charCodeAt(0))]));
      }
      return (await send("POST", `/${versionId}/commit`, "{}")).slug as string;
    }, publicUrl, Object.entries(files).map(([name, content]) => [name, content.toString("base64")]));

    await page.setViewport({ width: 390, height: 844 });
    await openPage(page, publicUrl + "/s/" + slug);
    const frame = (await (await page.waitForSelector("iframe.fs-frame"))!.contentFrame())!;
    const open = async (name: string) => {
      await frame.waitForSelector("#file-tree a");
      await frame.evaluate(() => { for (const folder of document.querySelectorAll("details")) folder.open = true; });
      await frame.locator(`a[href="docs/${encodeURIComponent(name)}"]`).click();
    };
    const back = async () => {
      await openReaderMore(page);
      await page.locator(`${readerMenu} :has(> [data-package-directory])`).click();
    };
    await frame.waitForSelector("#file-tree a");
    assert.deepEqual(await frame.$$eval("#file-tree a .name", names => names.map(name => name.textContent).sort()), ["Read me.md", "Tide table.pdf"]);

    await open("Tide table.pdf");
    await frame.waitForFunction(() => {
      const canvas = document.querySelector<HTMLCanvasElement>("#stage canvas");
      return canvas && canvas.width > 0 && canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data.some((value, at) => at % 4 === 0 && value < 100);
    });
    assert.equal(await frame.$("a[href*='download'], #dl, #err a"), null);
    await back();

    await open("Read me.md");
    await frame.waitForSelector("pre");
    assert.equal(await frame.$eval("pre", pre => pre.textContent), written);
    assert.ok(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    for (const [value, color] of [["dark", "rgb(22, 24, 28)"], ["light", "rgb(255, 255, 255)"]]) {
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value }]);
      await frame.waitForFunction(color => getComputedStyle(document.body).backgroundColor === color, {}, color);
    }
    await back();
    await frame.waitForSelector("#file-tree a");
  });
}
