import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { openMcp } from "../../../apps/api/test/publication-fixture.mts";
import { installCli } from "./cli.mts";
import { approveDevice, assertPreviewFrame, mountPath, openPage, startClientHarness } from "./fixture.mts";
import { assertShareFlow } from "./share-flow.mts";
import type { ElementHandle } from "puppeteer-core";

const description = "Created in Chromium and read by both external clients";
const heading = "Published from the standalone browser form";

const mounts = process.env.RESLOPE_MULTI_CLIENT_URL ? [mountPath(process.env.RESLOPE_MULTI_CLIENT_URL)] : ["", "/browser-publication"];
for (const mount of mounts) {
  test(`Chromium publishes, the installed CLI and MCP read, and unsigned Chromium opens shared links at ${mount || "/"}`, { timeout: 150_000 }, async t => {
    const { browser, directory, publicUrl, oidc, managed } = await startClientHarness(t, mount);
    const cli = await installCli(directory, publicUrl);
    const page = await browser.newPage();
    await page.setExtraHTTPHeaders({ "accept-language": "en-US" });
    await approveDevice(t, page, cli, publicUrl, oidc);

    const basePath = mountPath(publicUrl);
    await openPage(page, publicUrl + "/");
    await page.waitForSelector("main#main");
    assert.equal(await page.$eval(".skip-link", link => link.getAttribute("href")), "#main");
    await page.click(".home-upload-more");
    const paste = await page.waitForFunction(() => [...document.querySelectorAll('[role=menuitem]')]
      .find(item => item.checkVisibility() && item.textContent.trim() === "Paste HTML"));
    await (paste.asElement() as ElementHandle<Element>).click();
    await paste.dispose();
    await page.waitForSelector("#paste-html", { visible: true });
    await openPage(page, publicUrl + "/publish");
    const form = "main form.publish-html-form";
    await page.waitForSelector(form);
    await page.waitForFunction(() => !document.getElementById("web-state"));
    const title = `Browser publication ${randomUUID().slice(0, 8)}`;
    const html = `<!doctype html><html lang="en"><head><title>${title}</title></head><body><h1>${heading}</h1></body></html>`;
    await page.type("main input[name='title']", title);
    await page.type("main textarea[name='html']", html);
    await page.type("main textarea[name='description']", description);
    assert.equal(await page.$eval("main select[name='visibility']", field => field.value), "private");

    const postPath = basePath + "/api/v1/publications";
    const [created] = await Promise.all([
      page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === postPath),
      page.click(form + " button[type='submit']"),
    ]);
    assert.equal(created.status(), 200);
    const headers = created.request().headers();
    assert.match(headers["idempotency-key"], /^[a-f0-9]{32}$/);
    assert.equal(headers.authorization, undefined);
    const { slug, versionId, access } = await created.json();
    assert.equal(access, "private");
    const detailPath = `${basePath}/s/${encodeURIComponent(slug)}`;
    await page.waitForFunction(path => location.pathname === path, {}, detailPath);
    await page.waitForSelector("main [data-artifact-version]");
    assert.equal(await page.$eval("main h1", element => element.textContent), title);
    assert.equal(await page.$eval("main [data-artifact-description]", element => element.textContent), description);
    assert.equal(await page.$eval("main [data-artifact-version]", element => (element as HTMLElement).dataset.artifactVersion), versionId);
    await assertPreviewFrame(page, { publicUrl, slug, versionId, heading });

    const mcp = await openMcp(t, publicUrl, await cli.deviceToken());
    const [cliSource, mcpSource, info] = await Promise.all([
      cli.run("read", "--file", "index.html", "--", slug),
      mcp("read", { slug, file: "index.html" }),
      mcp("get_artifact", { slug }),
    ]);
    for (const source of [cliSource, mcpSource]) {
      assert.equal(source.slug, slug);
      assert.equal(source.versionId, versionId);
      assert.equal(source.text, html);
    }
    assert.equal(info.access, "private");
    assert.equal(info.description, description);
    const latest = await assertShareFlow({ browser, cli, mcp, publicUrl, slug, title, html, heading, versionId });
    if (!managed) t.diagnostic(`Browser published ${page.url()} (initial version ${versionId}, latest ${latest})`);
  });
}
