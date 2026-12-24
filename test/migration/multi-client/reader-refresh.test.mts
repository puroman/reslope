import assert from "node:assert/strict";
import test from "node:test";
import { openPage, openReaderMore, readerItem, signedOutContext, startClientHarness } from "./fixture.mts";
import type { Frame, Page } from "puppeteer-core";

for (const mount of ["", "/migration"]) {
  test("An open reader loads a new version once at " + (mount || "/"), { timeout: 60_000 }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount);
    const owner = await browser.newPage();
    owner.setDefaultTimeout(10_000);
    await openPage(owner, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
    await Promise.all([owner.waitForNavigation(), owner.click("button[name=account][value=owner]")]);
    const publish = (path: string, text: string, more: any) => owner.evaluate(async (url, body) => {
      const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error("Publishing " + response.status);
      return response.json();
    }, publicUrl + path, { ...more, html: `<h1>${text}</h1>` });
    const { slug, versionId: first } = await publish("/api/v1/publications", "First", { title: "Refreshing", visibility: "public" });
    const loads = (page: Page) => {
      const seen: any[] = [];
      page.on("request", (request: any) => { const url = new URL(request.url()); if (url.pathname === `${mount}/api/preview/${slug}/` && request.resourceType() === "document") seen.push(url.searchParams.get("__artifact_version") ?? url.searchParams.get("v")); });
      return seen;
    };
    const shows = (page: Page, text: string) => page.waitForFrame(async (frame: Frame) => frame.url().includes("/api/preview/") && await frame.evaluate(() => document.querySelector("h1")?.textContent).catch(() => null) === text);
    const guest = await signedOutContext(browser, publicUrl), reader = await guest.newPage();
    reader.setDefaultTimeout(10_000);
    await openPage(reader, `${publicUrl}/s/${slug}`);
    await shows(reader, "First");
    const { versionId: second } = await publish(`/api/v1/artifacts/${slug}/versions`, "Second", { mode: "paste" });
    const refreshed = loads(reader);
    await reader.locator(".version-toast ::-p-text(Refresh to view)").click();
    await shows(reader, "Second");
    await reader.waitForNetworkIdle({ idleTime: 400, concurrency: 1 });

    await openPage(owner, `${publicUrl}/s/${slug}`);
    await shows(owner, "Second");
    await openReaderMore(owner);
    await owner.locator(readerItem("Versions")).click();
    await owner.locator(".ver-row:nth-child(2)").click();
    await shows(owner, "First");
    await owner.waitForNetworkIdle({ idleTime: 400, concurrency: 1 });
    const rolledBack = loads(owner);
    await owner.locator(".version-list ::-p-text(Restore this version)").click();
    await owner.waitForFunction(() => !location.search);
    await owner.waitForFunction(id => (document.querySelector("[data-artifact-version]") as HTMLElement).dataset.artifactVersion !== id, {}, first);
    await shows(owner, "First");
    await owner.waitForNetworkIdle({ idleTime: 400, concurrency: 1 });
    const third = await owner.$eval("[data-artifact-version]", element => (element as HTMLElement).dataset.artifactVersion);
    assert.ok(![first, second].includes(third));
    assert.deepEqual({ refreshed, rolledBack }, { refreshed: [second], rolledBack: [third] });
    await guest.close();
  });
}
