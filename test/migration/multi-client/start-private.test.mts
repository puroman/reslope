import assert from "node:assert/strict";
import test from "node:test";
import { openPage, signedOutContext, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";

const heading = "Quarterly numbers";

for (const mount of ["", "/migration"]) {
  test("The link of an artifact that starts private opens for its owner only at " + (mount || "/"), {
    timeout: 120_000, skip: Boolean(process.env.RESLOPE_MULTI_CLIENT_URL),
  }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount);
    const [owner, other, nobody] = [await browser.newPage(), await (await signedOutContext(browser, publicUrl)).newPage(), await (await signedOutContext(browser, publicUrl)).newPage()];
    for (const page of [owner, other, nobody]) page.setDefaultTimeout(15_000);
    async function signIn(page: Page, account: string) {
      const button = `button[name="account"][value="${account}"]`;
      await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
      await page.waitForSelector(button);
      await Promise.all([page.waitForNavigation(), page.click(button)]);
    }
    await signIn(owner, "owner");
    await signIn(other, "collaborator");
    const send = (method: string, path: string, body?: object) => owner.evaluate(async ({ url, method, body }) => {
      const answer = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
      return { status: answer.status, data: await answer.json() };
    }, { url: publicUrl + "/api/v1/" + path, method, body });
    const { defaultWorkspace } = (await send("GET", "me/sharing/preferences")).data;
    const everybody = { workspaceId: defaultWorkspace.id, policy: { audience: "public", comments: true } };
    assert.equal((await send("PUT", "me/sharing/preferences", everybody)).status, 200);
    const publish = async (query: string) => {
      const { status, data } = await send("POST", "artifacts" + query, { mode: "paste", title: heading, html: `<!doctype html><title>${heading}</title><h1>${heading}</h1>` });
      assert.equal(status, 200);
      return data;
    };
    const [open, closed] = [await publish(""), await publish("?start=private")];
    assert.deepEqual([open.visibility, closed.visibility], ["public", "private"]);

    /** What a person has on the screen after they open the link: the artifact, or a page that does not even name it. */
    async function visit(page: Page, slug: string) {
      const answer = await page.goto(`${publicUrl}/s/${slug}`, { waitUntil: "domcontentloaded" });
      const frame = answer!.status() === 200 && await (await page.waitForSelector("iframe.fs-frame"))!.contentFrame();
      if (frame) await frame.waitForSelector("h1");
      return { status: answer!.status(), shown: frame ? await frame.$eval("h1", node => node.textContent) : null, named: (await page.content()).includes(heading) };
    }
    const reads = { status: 200, shown: heading, named: true }, refused = { status: 403, shown: null, named: false };
    for (const page of [owner, other, nobody]) assert.deepEqual(await visit(page, open.slug), reads);
    assert.deepEqual(await visit(owner, closed.slug), reads);
    for (const page of [other, nobody]) assert.deepEqual(await visit(page, closed.slug), refused);
  });
}
