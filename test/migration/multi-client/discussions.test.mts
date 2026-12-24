import assert from "node:assert/strict";
import test from "node:test";
import { mountPath, openPage, signedOutContext, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";

const wholePage = ".comment-panel .comment-composer", atPlace = ".place-card .comment-composer";

async function submit(page: Page, path: string, feedback: string, composer: string) {
  await page.locator(composer + " textarea").fill(feedback);
  const [response] = await Promise.all([
    page.waitForResponse((r: any) => r.request().method() === "POST" && new URL(r.url()).pathname === path),
    page.locator(composer + ' button[type="submit"]').click(),
  ]);
  assert.ok([200, 201].includes(response.status()), `Save returned HTTP ${response.status()}`);
  return response.json();
}

const mounts = process.env.RESLOPE_MULTI_CLIENT_URL ? [mountPath(process.env.RESLOPE_MULTI_CLIENT_URL)] : ["", "/migration"];
for (const mount of mounts) {
  test(`Discussion bookmark, anchored thread and reply at ${mount || "/"}`, { timeout: 90_000 }, async t => {
    const { browser, publicUrl } = await startClientHarness(t, mount);
    const page = await browser.newPage();
    page.setDefaultTimeout(12_000);
    await page.setViewport({ width: 1440, height: 960 });
    await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
    const account = "button[name=account][value=owner]";
    await page.waitForSelector(account);
    await Promise.all([page.waitForNavigation(), page.click(account)]);
    const { slug, versionId } = await page.evaluate(async base => {
      const response = await fetch(base + "/api/v1/publications", { method: "POST",
        headers: { "content-type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ title: "Discussion review", visibility: "private", html:
          "<!doctype html><html><head><title>Discussion review</title></head><body><h1 style='margin-top:200px'>Release checklist</h1><p>Document for a local discussion.</p></body></html>" }) });
      if (response.status !== 200) throw Error("Fixture publication HTTP " + response.status);
      return response.json();
    }, publicUrl);
    const reader = publicUrl + "/s/" + slug, endpoint = mount + "/api/v1/artifacts/" + slug + "/comments";
    const response = await openPage(page, reader + "/comments");
    assert.equal(new URL(response.url()).pathname, mount + "/s/" + slug);
    assert.equal(new URL(page.url()).searchParams.get("comments"), "all");
    await page.waitForSelector(".comment-start", { visible: true });
    await page.waitForFunction(() => document.querySelector('.comment-tabs [aria-pressed="true"] span')?.textContent === "0");
    const frameElement = await page.waitForSelector("iframe.fs-frame");
    assert.doesNotMatch(await frameElement!.evaluate(el => el.sandbox.value), /allow-same-origin/);
    const frame = await page.waitForFrame(candidate =>
      candidate.parentFrame() === page.mainFrame() && candidate.url().startsWith(publicUrl + "/api/preview/"));
    // A place can be chosen once the page takes part in commenting.
    await frame.waitForSelector("[data-artifact-comment-overlay]");
    await page.locator(".comment-start").click();
    await page.waitForSelector(".comment-selection", { visible: true });
    await frame.click("h1", { offset: { x: 12, y: 16 } });
    await page.waitForFunction(() => document.querySelector(".comment-quote-text")?.textContent.includes("Release checklist"));
    const note = "Please confirm the release checklist.";
    const detail = await submit(page, endpoint, note, atPlace);
    const threadId = detail.thread.id;
    assert.equal(detail.space.versionId, versionId);
    assert.equal(detail.space.entry.kind, "main");
    assert.equal(detail.thread.anchor.kind, "html");
    await openPage(page, reader + "/comments?thread=" + encodeURIComponent(threadId));
    await page.waitForFunction(text => (document.querySelector(".comment-conversation") as HTMLElement)?.innerText.includes(text), {}, note);
    await page.waitForSelector(wholePage + ' textarea[aria-label="Reply"]', { visible: true });
    const answer = "Confirmed on the local revision.";
    await submit(page, endpoint + "/" + threadId + "/messages", answer, wholePage);
    await page.reload();
    await page.waitForFunction(text => (document.querySelector(".comment-conversation") as HTMLElement)?.innerText.includes(text), {}, answer);
    const actual = await page.evaluate(async path => {
      const r = await fetch(path);const body = await r.json();
      return { code: r.status, messages: body.messages.items.map((m: any) => m.content.body) };
    }, endpoint + "/" + threadId);
    assert.equal(actual.code, 200);
    assert.ok(actual.messages.includes(note) && actual.messages.includes(answer));
    const guest = await signedOutContext(browser, publicUrl), anonymous = await guest.newPage();
    const denied = await anonymous.goto(reader + "/comments?thread=" + threadId);
    assert.ok([403, 404].includes(denied!.status()));
    assert.ok(!(await anonymous.content()).includes(note));
    const privateThread = await anonymous.evaluate(async path => {
      const r = await fetch(path);return { status: r.status, body: await r.text() };
    }, endpoint + "/" + threadId);
    assert.ok([403,404].includes(privateThread.status));
    assert.ok(!privateThread.body.includes(note));
    const share = await page.evaluate(async ({ url, versionId }) => {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ policy: "public", mode: "comment", versionId }) });
      if (r.status !== 201 && r.status !== 200) throw Error("Share creation HTTP " + r.status);
      const data = await r.json();
      return { token: data.token, id: data.share.id };
    }, { url: publicUrl + "/api/v1/artifacts/" + slug + "/shares", versionId });

    const participant = await browser.createBrowserContext(), member = await participant.newPage();
    member.setDefaultTimeout(12_000);
    await member.setViewport({ width: 1440, height: 960 });
    await openPage(member, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/" }));
    const team = "button[name=account][value=team]";
    await member.waitForSelector(team);
    await Promise.all([member.waitForNavigation(), member.click(team)]);
    const shareUrl = publicUrl + "/v/" + encodeURIComponent(share.token);
    assert.equal((await member.goto(shareUrl + "?comments=all"))!.status(), 200);
    await member.waitForSelector(wholePage, { visible: true });
    assert.ok(!(await member.$eval("aside", el => el.innerText)).includes(note));
    const sharedNote = "Feedback from the shared discussion.";
    const sharedThread = await submit(member, endpoint, sharedNote, wholePage);
    assert.equal(sharedThread.space.versionId, versionId);
    assert.deepEqual(sharedThread.space.entry, { kind: "share", shareId: share.id });
    assert.equal(sharedThread.thread.anchor.kind, "document");
    // From the private page, address a selection to just this review.
    await openPage(page, reader + "?comments=all");
    await page.waitForSelector(".comment-start");
    const preview = await (await page.waitForSelector("iframe.fs-frame"))!.contentFrame();
    await preview!.waitForSelector("h1");
    await preview!.$eval("h1", title => getSelection()!.selectAllChildren(title));
    await preview!.locator("[data-comment-selection]").click();
    await page.locator(".comment-destination [data-trigger]").click();
    await page.locator(`.comment-destination-options [data-value="${share.id}"]`).click();
    const excerpt = "A question for this review only.";
    await page.locator(atPlace + " textarea").fill(excerpt);
    const [saved] = await Promise.all([
      page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === endpoint),
      page.locator(atPlace + ' button[type="submit"]').click(),
    ]);
    assert.ok(saved.ok());
    const selected = await saved.json();
    assert.deepEqual(selected.space.entry, { kind: "share", shareId: share.id });
    assert.equal(selected.thread.anchor.quote.exact, "Release checklist");

    await anonymous.setViewport({ width: 1440, height: 960 });
    await openPage(anonymous, shareUrl + "?comments=all");
    await anonymous.locator(`[data-pin="${selected.thread.id}"]`).click();
    const conversation = (text: string) => anonymous.waitForFunction(body =>
      (document.querySelector(".comment-conversation") as HTMLElement)?.innerText.includes(body), {}, text);
    await conversation(excerpt);
    await anonymous.evaluate(id => { location.hash = "comment=" + id; }, sharedThread.thread.id);
    await conversation(sharedNote);
    assert.equal(await anonymous.$(".comment-workspace textarea"), null);
    assert.ok(!(await anonymous.content()).includes(note));

    const removed = await page.evaluate(async path => (await fetch(path, { method: "DELETE" })).status,
      mount + "/api/v1/artifacts/" + slug + "/shares/" + share.id);
    assert.equal(removed, 200);
    await member.reload();
    await member.waitForFunction(() => !document.querySelector(".fs-viewer") && !!document.querySelector("main h1"));
    assert.ok(!(await member.content()).includes(sharedNote));

    // A rollback makes a new revision, even when it restores the same content.
    await openPage(page, reader + "?comments=all");
    const draft = "Keep the wording on the original revision.";
    await page.locator(wholePage + " textarea").fill(draft);
    await page.waitForFunction(() => (document.querySelector(".comment-composer") as HTMLElement)?.innerText.includes("Draft saved"));
    const restored = await page.evaluate(async ({ url, versionId }) => {
      const reply = await fetch(url, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ versionId }) });
      if (!reply.ok) throw Error("Rollback returned HTTP " + reply.status);
      return (await reply.json()).versionId;
    }, { url: publicUrl + "/api/v1/artifacts/" + slug + "/rollback", versionId });
    assert.notEqual(restored, versionId);
    await openPage(page, reader + "?comments=all");
    await page.waitForSelector(`[data-artifact-version="${restored}"]`);
    await page.locator(".comment-draft-recovery summary").click();
    await page.locator(".comment-draft-recovery a").click();
    await page.waitForFunction(body => (document.querySelector(".comment-composer textarea") as HTMLInputElement)?.value === body, {}, draft);
    assert.equal(await page.$eval("[data-artifact-version]", el => (el as HTMLElement).dataset.artifactVersion), versionId);
    t.diagnostic(`Artifact ${slug}, revision ${versionId}, thread ${threadId}, owner HTTP 200, anonymous page ${denied!.status()} and thread ${privateThread.status}`);
  });
}
