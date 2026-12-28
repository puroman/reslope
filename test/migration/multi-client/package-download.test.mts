import assert from "node:assert/strict";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { openPage, signedOutContext, signInAs, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";

const page = `<!doctype html><h1>Report</h1><a id="data" href="data/Tide table.csv" download>Data</a> <a id="hidden" href=".env" download>Hidden</a> <a id="missing" href="none.csv" download>Missing</a>
<a id="long" download>Long</a><script>document.querySelector("#long").href = "report.pdf" + encodeURIComponent("\\u00a0".repeat(500)) + "_".repeat(200) + ".exe"</script>`;
const dialog = '[role="alertdialog"]';
let folders = 0;

for (const mount of ["", "/migration"]) {
  test(`A link in a package saves one file after a question at ${mount || "/"}`, { timeout: 90_000 }, async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires an isolated package");
    const { browser, publicUrl, directory } = await startClientHarness(t, mount), owner = await browser.newPage();
    await signInAs(owner, publicUrl, "owner");
    const { slug, first, token } = await owner.evaluate(async (base, page) => {
      const send = async (method: string, path: string, body?: BodyInit) => {
        const response = await fetch(base + "/api/v1/" + path, { method, body, headers: typeof body === "string" ? { "content-type": "application/json" } : {} });
        if (!response.ok) throw Error(method + path + ": " + response.status + await response.text());
        return response.json();
      };
      const publish = async (data: string, target?: object) => {
        const { versionId } = await send("POST", "uploads", JSON.stringify({ ...target, package: { source: "folder" } }));
        for (const [name, content] of [["index.html", page], ["data/Tide table.csv", data], [".env", "SECRET=1"]]) {
          await send("PUT", `uploads/${versionId}/files/${name.split("/").map(encodeURIComponent).join("/")}`, new Blob([content]));
        }
        return { versionId, slug: (await send("POST", `uploads/${versionId}/commit`, "{}")).slug as string };
      };
      const one = await publish("first"), { token } = await send("POST", `artifacts/${one.slug}/shares`, JSON.stringify({ policy: "public", mode: "view", versionId: one.versionId }));
      await publish("second", { slug: one.slug });
      return { slug: one.slug, first: one.versionId, token };
    }, publicUrl, page);

    async function open(page: Page, address: string) {
      const saved = join(directory, String(folders++));
      await mkdir(saved);
      page.setDefaultTimeout(15_000);
      await (page.browserContext() as any).setDownloadBehavior({ policy: "allow", downloadPath: saved });
      const asked: string[] = [];
      page.on("request", request => { if (new URL(request.url()).pathname.endsWith("/download")) asked.push(new URL(request.url()).search); });
      await openPage(page, publicUrl + address);
      const frame = (await (await page.waitForSelector("iframe.fs-frame"))!.contentFrame())!;
      await frame.waitForSelector("#data");
      const answer = async (label: string) => {
        await page.waitForSelector(dialog, { visible: true });
        const text = await page.$eval(dialog, box => box.textContent!);
        await page.locator(`${dialog} ::-p-xpath(.//button[normalize-space()="${label}"])`).click();
        return text;
      };
      return { frame, saved, asked, answer, gone: () => page.waitForSelector(dialog, { hidden: true }) };
    }
    async function saves(reader: Awaited<ReturnType<typeof open>>, content: string) {
      await reader.frame.click("#data");
      assert.match(await reader.answer("Download"), /Download file\?.*Tide table\.csv/);
      await reader.gone();
      for (let wait = 0; (await readdir(reader.saved)).join() !== "Tide table.csv" && wait < 100; wait++) await delay(50);
      assert.deepEqual(await readdir(reader.saved), ["Tide table.csv"]);
      assert.equal(await readFile(join(reader.saved, "Tide table.csv"), "utf8"), content);
    }

    const now = await open(owner, "/s/" + slug);
    await now.frame.click("#data");
    await now.answer("Cancel");
    await now.gone();
    await now.frame.click("#hidden");
    await now.frame.click("#missing");
    assert.match(await now.answer("Download"), /none\.csv/);
    await owner.waitForFunction(dialog => /file not found/.test(document.querySelector(dialog)?.textContent ?? ""), {}, dialog);
    assert.equal(now.asked.length, 1);
    assert.deepEqual(await readdir(now.saved), []);
    await now.answer("Cancel");
    await now.gone();
    await owner.setViewport({ width: 390, height: 844 });
    await now.frame.click("#long");
    await owner.waitForSelector(dialog, { visible: true });
    assert.deepEqual(await owner.$eval(dialog, box => {
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      while (walker.nextNode() && !walker.currentNode.textContent!.includes("report.pdf"));
      const node = walker.currentNode as Text, end = document.createRange(), at = node.data.indexOf(".exe");
      end.setStart(node, at);
      end.setEnd(node, at + 4);
      const { left, top, right, bottom } = end.getBoundingClientRect(), hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
      return [hit === node.parentElement, node.data.includes("report.pdf ___")];
    }), [true, true], "the end of a long name shows");
    await now.answer("Cancel");
    await now.gone();
    await owner.setViewport({ width: 1280, height: 900 });
    await saves(now, "second");

    await saves(await open(await browser.newPage(), `/s/${slug}?version=${first}`), "first");

    const visitor = await (await signedOutContext(browser, publicUrl)).newPage(), shared = await open(visitor, "/v/" + token);
    await saves(shared, "first");
    assert.match(shared.asked[0], new RegExp(first));
  });
}
