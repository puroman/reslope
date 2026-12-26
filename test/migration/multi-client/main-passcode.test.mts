import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { installCli } from "./cli.mts";
import { approveDevice, assertPreviewFrame, openPage, settleWelcome, signedOutContext, signInAs, startClientHarness } from "./fixture.mts";

for (const mount of ["", "/migration"]) {
  test(`The main artifact link accepts and revokes a passcode at ${mount || "/"}`, { timeout: 120_000 }, async t => {
    assert.ok(!process.env.RESLOPE_MULTI_CLIENT_URL, "Requires disposable artifact settings");
    const { browser, directory, oidc, publicUrl } = await startClientHarness(t, mount);
    const owner = await browser.newPage();
    const cli = await installCli(directory, publicUrl);
    await approveDevice(t, owner, cli, publicUrl, oidc);
    const file = join(directory, "protected.html");
    const title = "Private passcode report " + randomUUID();
    await writeFile(file, "<!doctype html><h1>Protected historical revision</h1>");
    const { slug, versionId } = await cli.run("publish", file, "--title", title, "--visibility", "private", "--operation-key", randomUUID());
    await writeFile(file, "<!doctype html><h1>Protected latest revision</h1>");
    const latest = await cli.run("update", "--expected-version", versionId, "--operation-key", randomUUID(), "--", slug, file);
    assert.notEqual(latest.versionId, versionId);
    await cli.run("versions", "official", "--", slug, versionId);
    const source = publicUrl + "/api/v1/artifacts/" + slug;
    const settings = source + "/main-sharing";
    const unlock = settings + "/unlock";
    const reader = publicUrl + "/s/" + slug;
    const historical = reader + "?version=" + versionId;
    async function change(body: any) {
      return owner.evaluate(async ({ url, body }) => {
        const response = await fetch(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        return { status: response.status, state: await response.json() };
      }, { url: settings, body });
    }
    const configured = await change({ action: "custom", policy: { audience: "passcode", comments: true } });
    assert.equal(configured.status, 200);
    assert.equal(configured.state.policy.audience, "passcode");
    const code = configured.state.passcode;
    assert.match(code, /^[2-9A-HJ-NP-Z]{6}$/);

    await openPage(owner, reader);
    await assertPreviewFrame(owner, { publicUrl, slug, versionId: latest.versionId, heading: "Protected latest revision" });
    for (const url of [source, source + "?view=reader", source + "?view=metadata"]) {
      const response = await fetch(url);
      assert.equal(response.status, 404);
      assert.doesNotMatch(await response.text(), /Protected|passcode_required/);
    }
    for (const view of ["reader", "metadata"]) {
      const response = await fetch(source + "?controls=reader&view=" + view);
      assert.equal(response.status, 403);
      assert.match(response.headers.get("cache-control")!, /private, no-store/);
      assert.deepEqual(await response.json(), { error: "Passcode required", code: "main_passcode_required" });
    }
    const anonymousPreview = await fetch(publicUrl + "/api/preview/" + slug + "/");
    assert.ok([403, 404].includes(anonymousPreview.status));
    assert.doesNotMatch(await anonymousPreview.text(), /Protected (historical|latest)/);

    const guest = await browser.createBrowserContext();
    try {
      const page = await guest.newPage();
      await page.setExtraHTTPHeaders({ "Accept-Language": "en-US" });
      page.setDefaultTimeout(10_000);
      await page.setRequestInterception(true);
      let scripts = false; // The form works without scripts; the reader needs them to open the frame.
      page.on("request", request => void (request.resourceType() === "script" && !scripts ? request.abort() : request.continue()));
      t.diagnostic("Challenge reaches the direct reader");
      const start = await openPage(page, historical);
      assert.equal(start.headers()["cache-control"], "private, no-store");
      assert.equal(start.headers()["x-robots-tag"], "noindex, nofollow");
      assert.ok(!(await start.text()).includes(title));
      const form = 'main form:has(input[name="passcode"])';
      await page.waitForSelector(form, { visible: true });
      assert.equal(await page.$eval(form, el => el.action), unlock);
      assert.equal(await page.$eval('#main-passcode', el => (el as HTMLInputElement).labels![0].textContent), "Passcode");
      assert.equal(await page.$eval('[name="version"]', el => (el as HTMLInputElement).value), versionId);
      assert.equal(await page.$("iframe"), null);

      const enter = async (value: any) => {
        await page.click("#main-passcode", { count: 3 });
        await page.type("#main-passcode", value);
        await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click(form + ' button[type="submit"]')]);
      };
      t.diagnostic("Native form rejects a wrong code");
      await enter("wrong");
      await page.waitForSelector(form + " [role=alert]");
      assert.equal(await page.$eval(form + " [role=alert]", el => el.textContent), "Incorrect passcode");
      assert.equal(new URL(page.url()).searchParams.get("version"), versionId);
      assert.equal((await guest.cookies()).some(cookie => cookie.name.startsWith("ah_main_")), false);

      t.diagnostic("Native form admits the saved historical version");
      await enter(code.toLowerCase());
      assert.equal(page.url(), historical);
      const admission = (await guest.cookies()).find(cookie => cookie.name.startsWith("ah_main_"));
      assert.equal(admission?.httpOnly, true);
      assert.equal(admission.sameSite, "Lax");
      scripts = true;
      await page.reload();
      await assertPreviewFrame(page, { publicUrl, slug, versionId, heading: "Protected historical revision" });
      t.diagnostic("Rotating the passcode withdraws the previous reader cookie");
      const rotated = await change({ action: "reset-passcode", expectedRevision: configured.state.revision });
      assert.equal(rotated.status, 200);
      assert.notEqual(rotated.state.passcode, code);
      await page.reload();
      await page.waitForSelector(form, { visible: true });
      assert.equal(await page.$("iframe"), null);
      await enter(rotated.state.passcode);
      await assertPreviewFrame(page, { publicUrl, slug, versionId, heading: "Protected historical revision" });
    } finally {
      await guest.close();
    }

    t.diagnostic("A named editor signs in from the passcode page and needs no passcode");
    const signedOut = await signedOutContext(browser, publicUrl);
    try {
      const page = await signedOut.newPage();
      page.setDefaultTimeout(10_000);
      await signInAs(page, publicUrl, "collaborator");
      const editor = await page.evaluate(async url => (await (await fetch(url)).json()).user.id, publicUrl + "/api/v1/auth/me");
      const granted = await owner.evaluate(async (base, site, id) => {
        const { siteId } = await (await fetch(site + "/sharing")).json();
        return (await fetch(base + "/api/v1/authorization/bindings", { method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ resource: { type: "site", id: siteId }, subject: { type: "user", id }, roleId: "editor" }) })).status;
      }, publicUrl, source, editor);
      assert.equal(granted, 200);
      await signInAs(page, publicUrl, "team");
      await openPage(page, historical);
      assert.match(await page.$eval("main", el => el.innerText), /member@team\.example\.test/);
      assert.equal(await page.$("iframe"), null);
      assert.ok(!(await page.content()).includes(title));
      await page.locator('main ::-p-aria([name="Switch account"][role="button"])').click();
      const account = "button[name=account][value=collaborator]";
      await page.waitForSelector(account);
      await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click(account)]);
      await settleWelcome(page);
      assert.equal(page.url(), historical);
      await assertPreviewFrame(page, { publicUrl, slug, versionId, heading: "Protected historical revision" });
    } finally { await signedOut.close(); }
  });
}
