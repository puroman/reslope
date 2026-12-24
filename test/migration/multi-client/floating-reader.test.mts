import assert from "node:assert/strict";
import test from "node:test";
import { openPage, settleWelcome, signedOutContext, startClientHarness } from "./fixture.mts";
import type { TestContext } from "node:test";

async function exerciseFloatingReader(t: TestContext, mount: string) {
  const { browser, publicUrl } = await startClientHarness(t, mount, { seedFeed: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(6500);

  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
  await openPage(page, publicUrl + "/api/auth/login?" + new URLSearchParams({ return_to: mount + "/s/fixture-public" }));
  await Promise.all([page.waitForNavigation(), page.click("button[name=account][value=owner]")]);
  await settleWelcome(page);
  const { slug } = await page.evaluate(async base => {
    const html = `<!doctype html><meta name="viewport" content="width=device-width">
        <style>body{margin:7vh auto;padding:0 7vw;max-width:810px;background:#f6edde;color:#382b23;font:18px/1.5 system-ui}
        h1{font:clamp(44px,7vw,84px)/1 Georgia;letter-spacing:-.04em}h2{font:28px Georgia}
        header,section{border-bottom:1px solid #bc8353;padding:16px 0}header{font:13px monospace;letter-spacing:2px}</style>
        <header>STUDIO LIBRARY</header><h1>Field Guide<br>Publishing with Agents</h1>
        <section>A working reference for the next design review.</section><h2>Before the review</h2>
        <section>Check who can see the latest revision and leave a note beside the passage you want to discuss.</section>
        <div style="height:150vh" aria-hidden="true"></div>`;
    const response = await fetch(base + "/api/v1/publications", {
      method:"POST", headers:{"content-type":"application/json","Idempotency-Key":crypto.randomUUID()},
      body:JSON.stringify({title:"Field guide",visibility:"public",html:html.replace("Before the review","First draft")})
    });
    if (!response.ok) throw Error("Publication HTTP " + response.status);
    const publication = await response.json();
    const updated = await fetch(base + "/api/v1/artifacts/" + publication.slug + "/versions", {
      method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({mode:"paste",html})
    });
    if (!updated.ok) throw Error("Revision HTTP " + updated.status);
    return publication;
  }, publicUrl);
  const reader = publicUrl + "/s/" + slug;
  const capture = async (label: string) => {
    if (!process.env.READER_SHOTS) return;
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(document.getAnimations().filter(a => a.playState === "running" && (a.effect?.getComputedTiming().endTime as number) < 500).map(a => a.finished.catch(() => {})));
    });
    await page.screenshot({ path: process.env.READER_SHOTS + (mount ? "migration-" : "root-") + label + ".png" });
  };
  const wholePage = ".comment-panel .comment-composer", atPlace = ".place-card .comment-composer";
  const write = async (composer: string, text: string) => {
    await page.locator(composer + " textarea").fill(text);
    await page.locator(composer + ' button[type="submit"]').click();
  };
  const shows = (selector: string, text: string) => page.waitForFunction((where, wanted) =>
    document.querySelector<HTMLElement>(where)?.innerText.includes(wanted), {}, selector, text);
  const place = async (label: string) => {
    await page.locator('[aria-label="Panel position"]').click();
    await page.locator(`[role="menuitemradio"] ::-p-text(${label})`).click();
  };
  // The bar leaves while the page scrolls down and returns on the way up.
  const showBar = async () => {
    const frame = await (await page.$(".fs-frame"))!.contentFrame();
    await frame!.evaluate(() => { scrollTo(0, 200); });
    await page.waitForSelector(".reader-header[data-tucked]");
    await frame!.evaluate(() => { scrollTo(0, 0); });
    await page.waitForSelector(".reader-header:not([data-tucked])");
  };
  const comments = '.reader-header [aria-label="Comments"]';
  const box = (selector: string) => page.$eval(selector, el => el.getBoundingClientRect().toJSON());
  await page.setViewport({width:1440,height:900});
  await openPage(page, reader);
  await page.waitForNetworkIdle();
  const other = await signedOutContext(browser, publicUrl);
  const collaborator = await other.newPage();
  await openPage(collaborator, publicUrl + "/api/auth/login?return_to=" + encodeURIComponent(new URL(reader).pathname));
  await Promise.all([collaborator.waitForNavigation(), collaborator.click("button[name=account][value=collaborator]")]);
  await settleWelcome(collaborator);
  await collaborator.locator(".reader-toggle").click();
  await collaborator.locator(".quick-love").click();
  await collaborator.waitForSelector('.quick-love[aria-pressed="true"]');
  await other.close();
  await openPage(page, reader);
  await page.waitForSelector(".indicator-badge");
  for (const width of [390,1440]) {
    await page.setViewport({width,height:width === 390 ? 844 : 900,hasTouch:width === 390});
    await capture(width + "-indicator");
    await page.locator(".reader-indicator").click();
    await page.waitForSelector(comments, { visible: true });
    assert.ok(await page.$(".reader-header .quick-love"));
    assert.equal(await page.$(".comment-composer"),null);
    await capture(width + "-header");
    if (width === 390) {
      const frame = await (await page.waitForSelector(".fs-frame"))!.contentFrame();
      const session = await page.createCDPSession();
      try {
        const touch = (type: any, y?: any) => session.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: y === undefined ? [] : [{ x: 300, y }],
        });
        await frame!.evaluate(() => {
          document.addEventListener("scrollend", () => { window.testScrollEnded = true; }, { once: true });
        });
        await touch("touchStart", 620);
        for (const y of [590, 550, 510, 470, 430, 390]) await touch("touchMove", y);
        await touch("touchEnd");
        await frame!.waitForFunction(() => scrollY > 100 && window.testScrollEnded);
        await page.waitForSelector(".reader-header", { visible: true });
        await page.touchscreen.tap(300, 390);
        await page.waitForSelector(".reader-indicator", { visible: true });
        await page.locator(".reader-indicator").click();
        await frame!.evaluate(() => scrollTo(0, 0));
      } finally {
        await session.detach();
      }
    }
    await page.locator(".reader-close").click();
  }
  await page.locator(".reader-indicator").click();
  await page.setRequestInterception(true);
  const rejectLove = (request: any) => request.method() === "PUT" && new URL(request.url()).pathname.endsWith("/likes")
    ? request.respond({status:503,body:"Unavailable"}) : request.continue();
  page.on("request", rejectLove);
  await page.locator(".quick-love").click();
  await page.waitForFunction(() => document.body.innerText.includes("Could not update your like"));
  assert.equal(await page.$(".love-cloud"),null);
  await page.setRequestInterception(false);
  page.off("request", rejectLove);
  await page.waitForSelector('.quick-love[aria-pressed="false"]:enabled');
  await page.locator(".quick-love").click();
  await page.waitForSelector('.quick-love[aria-pressed="true"] .love-cloud');
  assert.equal(await page.$(".comment-notice"),null);
  await page.evaluate(() => document.querySelector(".love-cloud")!.getAnimations({subtree:true}).forEach(a => {
    a.pause(); a.currentTime = 340;
  }));
  await capture("love");
  await page.locator(".reader-toggle").click();
  assert.equal(await page.$(".love-cloud"),null);
  await page.locator(".reader-toggle").click();
  assert.equal(await page.$eval(".quick-love",el => el.getAttribute("aria-pressed")),"true");
  await page.emulateMediaFeatures([{name:"prefers-reduced-motion",value:"reduce"}]);
  for (const liked of ["false","true"]) {
    await page.locator(".quick-love").click();
    await page.waitForSelector('.quick-love[aria-pressed="'+liked+'"]:enabled');
    assert.equal(await page.$(".love-cloud"),null);
  }
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
  await page.locator(comments).click();
  await write(wholePage, "General feedback");
  await page.waitForSelector('.place-card [aria-label="Reply"]');
  await write(atPlace, "Thread reply");
  await shows(".place-card .comment-thread", "Thread reply");
  await page.waitForSelector(".place-card .comment-message-menu");
  await page.locator('.place-card [aria-label="Close comment"]').click();
  await page.locator('.activity-tools [aria-label="Close comments"]').click();
  await page.locator(".comment-start").click();
  await page.waitForSelector(".comment-selection");
  const frame = await (await page.$(".fs-frame"))!.contentFrame();
  await frame!.locator("h2").click();
  await page.waitForSelector(".place-card .comment-quote-text");
  const createdThread = page.waitForResponse(response => response.ok()
    && response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/comments"));
  await write(atPlace, "Review this heading");
  const { thread } = await (await createdThread).json();
  const headingPin = `[data-pin="${thread.id}"]`;
  await shows(".place-card .comment-thread", "Review this heading");
  assert.equal(await page.$(".comment-notice"),null);
  await page.locator('.place-card [aria-label="Close comment"]').click();
  await page.waitForSelector(".place-card", { hidden: true });
  await page.locator(headingPin).click();
  await page.waitForSelector(".place-card .thread-passage");
  const pin = await box(headingPin), card = await box(".place-card");
  assert.ok(card.right <= pin.left || card.left >= pin.right || card.top >= pin.bottom || card.bottom <= pin.top, "The comment opens beside its pin");
  await capture("1440-pin-thread");
  await page.locator('.place-card [aria-label="Close comment"]').click();
  await showBar();
  await page.locator(comments).click();
  await place("Floating");
  await page.waitForSelector('.activity-panel[data-mode="float"]');
  await page.locator(".comment-tabs ::-p-text(Activity)").click();
  await page.waitForSelector(".activity-row");
  assert.equal(await page.$$eval(".activity-row a", links => links.filter(a => a.textContent === "Versions 1–2").length),1);
  await capture("1440-activity");
  await page.locator(".activity-compare").click();
  await page.waitForSelector(".reader-comparison[open]");
  const compared = await box(".reader-comparison");
  assert.deepEqual([compared.x, compared.y, compared.width, compared.height].map(Math.round), [0, 0, 1440, 900]);
  await capture("1440-compare");
  assert.equal(await page.$$eval(".comparison-frame", frames => frames.filter(f => f.hasAttribute("sandbox")).length),2);
  await page.keyboard.press("Escape");
  const beforeSize = await box(".activity-panel");
  const corner = await box(".activity-grip.sw");
  await page.mouse.move(corner.x + 6,corner.y + 6);
  await page.mouse.down(); await page.mouse.move(corner.x - 44,corner.y + 40); await page.mouse.up();
  await page.waitForFunction(width => document.querySelector(".activity-panel")!.getBoundingClientRect().width > width, { timeout: 5000 }, beforeSize.width);
  const head = await box(".comment-panel-header");
  const headX = head.x + head.width / 2, headY = head.y + 16;
  assert.ok(await page.evaluate((x, y) => {
    const target = document.elementFromPoint(x, y);
    return target?.closest(".comment-panel-header") && !target.closest("button,a,input,select");
  }, headX, headY), "The floating panel header has a reachable drag target");
  await page.mouse.move(headX, headY);
  await page.mouse.down();
  await page.mouse.move(10, headY, { steps: 8 });
  await page.waitForSelector('.activity-dock-guide[data-side="left"]', { visible: true });
  await page.mouse.up();
  await page.waitForSelector('.activity-panel[data-mode="dock"][data-side="left"]');
  await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== "running" || animation.effect?.getTiming().iterations === Infinity));
  const separator = '[role="separator"][aria-label="Resize sidebar"]';
  const grip = await box(separator);
  const gripX = grip.x + grip.width / 2, gripY = grip.y + grip.height / 2;
  assert.ok(await page.evaluate((x, y, selector) => document.elementFromPoint(x, y)?.matches(selector),
    gripX, gripY, separator), "The dock resize separator receives pointer input");
  await page.mouse.move(gripX, gripY);
  await page.mouse.down();
  await page.mouse.move(490, gripY, { steps: 8 });
  await page.mouse.up();
  await page.waitForSelector(separator + '[aria-valuenow="490"]');
  await page.waitForFunction(() => Math.round(document.querySelector(".fs-frame")!.getBoundingClientRect().left) === 490);
  await capture("1440-docked-resized");
  await place("Right side");
  await page.waitForFunction(() => Math.round(document.querySelector(".fs-frame")!.getBoundingClientRect().right) === 950);
  await place("Floating");
  await page.waitForFunction(() => {
    const { left, width } = document.querySelector(".fs-frame")!.getBoundingClientRect();
    return Math.round(left) === 0 && width === 1440;
  });
  await page.setViewport({width:390,height:844});
  await page.waitForSelector('.activity-panel[data-mode="sheet"][data-detent="peek"]');
  await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== "running" || animation.effect?.getTiming().iterations === Infinity));
  assert.equal(await page.$(".activity-scrim"),null);
  await capture("390-sheet-peek");
  const grabber = await box(".activity-grabber");
  await page.mouse.move(grabber.x + 80, grabber.y + 10);
  await page.mouse.down(); await page.mouse.move(grabber.x + 80, grabber.y - 90); await page.mouse.up();
  await page.waitForSelector(".activity-scrim");
  await capture("390-sheet-full");
  await page.locator(".activity-row[data-thread-id]").click();
  await write('.comment-panel .comment-composer[data-kind="reply"]', "Mobile reply");
  await shows(".comment-panel .comment-thread", "Mobile reply");
  // An open thread fills the phone and covers the bar.
  await page.locator('.activity-tools [aria-label="Close comments"]').click();
  await showBar();
  await page.locator('#reader-tools [aria-label="Share"]').click();
  const sharing = '.unified-share[role="dialog"]';
  await page.waitForSelector(sharing, { visible: true });
  await page.keyboard.press("Escape");
  await page.waitForSelector(sharing, { hidden: true });
  await page.locator('#reader-tools [aria-label="More"]').click();
  await page.locator('.reader-card ::-p-aria([name="Library"][role="button"])').click();
  await page.locator('.reader-card input').fill("Field guide");
  await page.waitForSelector('.reader-card a[aria-current=true]');
  await page.locator('.reader-card button[aria-label=Back]').click();
  await page.waitForSelector(".reader-card .reader-pin");
  assert.equal(await page.$(".reader-full, .fs-bar, .fs-handle, .comment-rail"), null);
  await page.locator('.device-switch [aria-label="Mobile"]').click();
  await page.waitForFunction(() => document.querySelector(".fs-frame")!.getBoundingClientRect().width <= 400);
  await page.locator('.device-switch [aria-label="Desktop"]').click();
  await page.locator('.reader-card [data-ui-action="download"]').click();
  await page.waitForSelector("dialog[open]");
  await page.keyboard.press("Escape");
  await page.waitForSelector("dialog[open]", { hidden: true });
  const token = await page.evaluate(async endpoint => {
    const response = await fetch(endpoint,{method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({mode:"view",policy:"public"})});
    return (await response.json()).token;
  }, publicUrl + "/api/v1/artifacts/" + slug + "/shares");
  assert.ok(token);
  const guest = await signedOutContext(browser,publicUrl);
  const visitor = await guest.newPage();
  await visitor.setViewport({width:390,height:844,isMobile:true,hasTouch:true});
  await openPage(visitor,publicUrl + "/v/" + token + "?presentation=1");
  await visitor.waitForNetworkIdle();
  await visitor.tap(".reader-toggle");
  assert.equal(await visitor.$(".reader-people, .quick-love, .comment-composer"), null);
  await visitor.locator('#reader-tools [aria-label="More"]').click();
  assert.equal(await visitor.$eval(".presentation-exit",el=>(el as HTMLAnchorElement).href),publicUrl+"/v/"+token);
  await guest.close();

  const publication = await page.evaluate(async endpoint => {
    const response = await fetch(endpoint, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "paste", html: "<h1>Updated field guide</h1>" }),
    });
    if (!response.ok) throw Error("Version upload HTTP " + response.status);
    return response.json();
  }, publicUrl + "/api/v1/artifacts/" + slug + "/versions");
  await page.evaluate(() => sessionStorage.setItem("artifact:reader-tools", "full"));
  await openPage(page, reader);
  await page.locator(".reader-toggle").click();
  await page.locator(comments).click();
  await page.waitForFunction(() => document.querySelector('.reader-header [aria-label="Comments"] span')?.textContent === "2");
  assert.equal(await page.$eval(".reader-header .quick-love > span", el => el.textContent), "2");
  await page.locator('.comment-panel-heading [aria-label="Search"]').click();
  await page.waitForSelector(".comment-search");
  await page.locator('.comment-panel-heading [aria-label="List options"]').click();
  await page.waitForSelector(".comment-list-menu");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".comment-list-menu", { hidden: true });
  await page.locator(".comment-tabs ::-p-text(Activity)").click();
  await page.locator(".activity-row ::-p-text(Review this heading)").click();
  assert.equal(await page.$(".comment-history-banner"), null);
  const canvasVersion = () => page.evaluate(() => new URL((document.querySelector("iframe.fs-frame")! as HTMLIFrameElement).src).searchParams.get("__artifact_version"));
  assert.equal(await canvasVersion(), publication.versionId);
  const currentPreview = await page.$(".fs-frame");
  await page.locator(".comment-original-version button").click();
  await page.waitForSelector(".comment-history-banner");
  await page.waitForFunction(frame => !frame!.isConnected, {}, currentPreview);
  await page.waitForFunction(version => new URL((document.querySelector(".fs-frame")! as HTMLIFrameElement).src).searchParams.get("__artifact_version") !== version, {}, publication.versionId);
  const original = await (await page.$(".fs-frame"))!.contentFrame();
  await original!.waitForSelector("h2");
  assert.equal(await original!.$eval("h2", node => node.textContent), "Before the review");
  await page.locator(".comment-history-banner button").click();
  await page.waitForFunction(version => new URL((document.querySelector("iframe.fs-frame")! as HTMLIFrameElement).src).searchParams.get("__artifact_version") === version, {}, publication.versionId);
}

for (const mount of ["", "/migration"]) {
  test("Floating reader opens activity from the header, docks, resizes and expands on phones at " + (mount || "/"),
    { timeout: 150_000 }, t => exerciseFloatingReader(t, mount));
}
