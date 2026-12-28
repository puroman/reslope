import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { installCli } from "./cli.mts";
import { approveDevice, openPage, revealReader, startClientHarness } from "./fixture.mts";

for (const mount of ["", "/migration"]) {
  test(`Sign-in acknowledgement is session-gated and shown once at ${mount || "/"}`, { timeout: 90_000 }, async t => {
    const { browser, oidc, publicUrl } = await startClientHarness(t, mount);
    const guest = await browser.createBrowserContext();
    try {
      const page = await guest.newPage();
      page.setDefaultTimeout(10_000);
      await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
      const path = mount + "/";
      const callback = await page.goto(publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: path + "?scope=public&q=acknowledge#results" }));
      assert.equal(callback!.status(), 200);
      const account = "button[name='account'][value='owner']";
      await page.waitForSelector(account);
      const [response] = await Promise.all([
        page.waitForResponse(r => new URL(r.url()).pathname === mount + "/api/auth/callback"),
        page.waitForNavigation({ waitUntil: "domcontentloaded" }),
        page.click(account),
      ]);
      const redirect = new URL(response.headers().location);
      assert.equal(redirect.pathname, path);
      assert.equal(redirect.searchParams.get("welcome"), "0");
      assert.equal(oidc.exchanges, 1);

      const notice = ".toast[data-notice=welcome][role=status]";
      await page.waitForSelector(notice, { visible: true, timeout: 6000 });
      assert.equal(await page.$eval(notice + " span", element => element.textContent), "Signed in");
      assert.equal(page.url(), publicUrl + (mount ? "" : "/") + "?scope=public&q=acknowledge#results");
      await page.waitForSelector(notice, { hidden: true });
      await page.reload();
      assert.equal(await page.$(notice), null);

      const signedOut = await browser.newPage();
      await openPage(signedOut, publicUrl + "/?scope=public&welcome=8&test=keep#results");
      await signedOut.waitForFunction(() => !new URL(location.href).searchParams.has("welcome"));
      assert.equal(signedOut.url(), publicUrl + (mount ? "" : "/") + "?scope=public&test=keep#results");
      assert.equal(await signedOut.$(notice), null, "A URL hint does not authorize an acknowledgement");
    } finally {
      await guest.close();
    }
  });

  test(`Reader Back retains exact history entries through navigation at ${mount || "/"}`, { timeout: 120_000 }, async t => {
    const { browser, directory, oidc, publicUrl } = await startClientHarness(t, mount);
    const owner = await browser.newPage();
    owner.setDefaultTimeout(10_000);
    const cli = await installCli(directory, publicUrl);
    await approveDevice(t, owner, cli, publicUrl, oidc);
    const file = join(directory, "navigation.html");
    await writeFile(file, "<!doctype html><h1>Navigation history fixture</h1>");
    const { slug, versionId } = await cli.run("publish", file, "--title", "Navigation history fixture",
      "--visibility", "private", "--operation-key", randomUUID());
    assert.ok(versionId, "The installed publisher returns the actual snapshot ID");
    const listing = publicUrl + "/?q=Navigation&scope=owned&view=list#results";
    // The router writes the library under a mount without the last slash.
    const library = (address: string) => mount ? address.replace(publicUrl + "/", publicUrl) : address;
    const returned = library(listing);
    const reader = publicUrl + "/s/" + slug;
    const back = "[data-viewer-return]";
    const expectBack = async (url: any) => {
      await revealReader(owner);
      try {
        await owner.waitForFunction((selector, result) => (document.querySelector(selector) as HTMLAnchorElement)?.href === result,
          { timeout: 7000 }, back, url);
      } catch (error) {
        const actual = await owner.evaluate(selector => ({ url: location.href, back: (document.querySelector(selector) as HTMLAnchorElement)?.href,
          returnState: history.state?.artifactViewerReturn }), back);
        throw new Error("Expected Back to " + url + ", observed " + JSON.stringify(actual), { cause: error });
      }
    };
    // A page from the back/forward cache can show its address after goBack has returned.
    const expectAddress = (url: string) => owner.waitForFunction(address => location.href === address, {}, url);
    const native = async (url: any) => {
      await owner.evaluate(href => {
        const a = document.createElement("a");
        a.href = href;
        a.textContent = "Open mounted reader";
        a.id = "reader-navigation-fixture";
        a.style.cssText = "position:fixed;z-index:5000;top:150px;left:100px";
        document.body.appendChild(a);
      }, url);
      await Promise.all([owner.waitForNavigation({ waitUntil: "domcontentloaded" }), owner.click("#reader-navigation-fixture")]);
    };

    await openPage(owner, listing);
    await owner.waitForNetworkIdle({ idleTime: 400 });
    await native(reader);
    await expectBack(returned);
    const pinned = reader + "?version=" + versionId + "#preview";
    await native(pinned);
    await expectBack(returned);
    await owner.reload();
    await expectBack(returned);

    const fork = publicUrl + "/s/" + await owner.evaluate(async endpoint => (await (await fetch(endpoint, { method: "POST",
      headers: { "content-type": "application/json" }, body: "{}" })).json()).slug, publicUrl + "/api/v1/artifacts/" + slug + "/fork");
    assert.notEqual(fork, reader);
    await native(fork);
    await expectBack(pinned);
    await owner.goBack({ waitUntil: "domcontentloaded" });
    await expectAddress(pinned);
    await expectBack(returned);
    await owner.goForward({ waitUntil: "domcontentloaded" });
    await expectAddress(fork);
    await expectBack(pinned);
    const followBack = async (target: any) => {
      await owner.evaluate(selector => (document.querySelector(selector)! as HTMLElement).click(), back);
      await expectAddress(target);
    };
    await followBack(pinned);
    await expectBack(returned);
    await followBack(returned);

    const direct = await browser.newPage();
    await openPage(direct, reader);
    await revealReader(direct);
    await direct.waitForSelector(back);
    assert.equal(await direct.$eval(back, element => (element as HTMLAnchorElement).href), library(publicUrl + "/"));
  });
}
