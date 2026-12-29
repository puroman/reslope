import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { frameOf } from "../../../apps/web/test/chromium.mts";
import { buildCommentPdf } from "../../fixtures/comment-pdf.ts";
import { openPage, signInAs, startClientHarness } from "./fixture.mts";

/** As wide as a slide. */
const deck = (count: number) => Buffer.from(new TextDecoder().decode(buildCommentPdf(count)).replace("[0 0 612 792]", "[0 0 960 540]"));
/** Says what the document viewer says, and is none. It also names sizes, which nobody reads. */
const pretends = `<!doctype html><a href="talks/Deck.pdf">Deck</a><script>
  function say(detail) { parent.postMessage({ artifactDocViewer: { event: "slideshow", detail, height: 100, size: 100 }, height: 100 }, "*"); }
  onload = () => setTimeout(() => { say("enter"); document.body.dataset.said = ""; }, 100);
</script>`;

/** A phone whose browser keeps its bars, and what a test does with it. */
async function start(t: TestContext) {
  const { browser, publicUrl } = await startClientHarness(t, ""), page = await browser.newPage();
  page.setDefaultTimeout(8000);
  // An iPhone gives a page no full screen, so its bars stay.
  await page.evaluateOnNewDocument(() => { Reflect.deleteProperty(Element.prototype, "requestFullscreen"); });
  await signInAs(page, publicUrl, "owner");
  const send = (pdf: Buffer, folder?: string) => page.evaluate(async (content, folder) => {
    const send = async (method: string, path: string, body: BodyInit) => {
      const response = await fetch("/api/v1" + path, { method, body, headers: typeof body === "string" ? { "content-type": "application/json" } : {} });
      if (!response.ok) throw Error(`${path}: ${response.status} ${await response.text()}`);
      return response.json();
    };
    const pdf = new File([Uint8Array.from(atob(content), char => char.charCodeAt(0))], "Deck.pdf", { type: "application/pdf" });
    if (folder) {
      const { versionId } = await send("POST", "/uploads", JSON.stringify({ package: { source: "folder" } }));
      await send("PUT", `/uploads/${versionId}/files/index.html`, new Blob([folder]));
      await send("PUT", `/uploads/${versionId}/files/talks/Deck.pdf`, new Blob([pdf]));
      return (await send("POST", `/uploads/${versionId}/commit`, "{}")).slug as string;
    }
    const form = new FormData();
    form.set("mode", "file");
    form.set("file", pdf);
    return (await send("POST", "/artifacts", form)).slug as string;
  }, pdf.toString("base64"), folder);

  /** A browser without a window has no bars. So the window is what they leave, and the height without them is written into the stylesheet. */
  const phone = async (width: number, whole: number, visible: number) => {
    await page.setViewport({ width, height: visible, isMobile: true, hasTouch: true });
    await page.evaluate(whole => {
      const change = (rules: CSSRuleList) => { for (const rule of rules) {
        if (rule instanceof CSSStyleRule && rule.style.height === "100lvh") rule.style.height = "var(--whole)";
        if ("cssRules" in rule) change(rule.cssRules as CSSRuleList);
      } };
      for (const sheet of document.styleSheets) change(sheet.cssRules);
      document.documentElement.style.setProperty("--whole", `${whole}px`);
    }, whole);
  };
  const height = () => page.$eval(".fs-frame", frame => frame.getBoundingClientRect().height);
  const becomes = (wanted: number, name: string) => page.waitForFunction(wanted => document.querySelector(".fs-frame")!.getBoundingClientRect().height === wanted, {}, wanted)
    .catch(async () => assert.fail(`${name}: the frame is ${await height()} high and not ${wanted}`));
  const inside = async () => frameOf(await page.waitForSelector(".fs-frame"));
  const press = async (id: string) => {
    const frame = await inside();
    await frame.waitForSelector(".textLayer");
    await frame.$eval(id, button => (button as HTMLElement).click());
  };

  /** The slide is drawn anew for the new height. */
  const slideIsWhole = async (name: string, visible: number) => {
    const frame = await inside(), at = () => frame.$eval("#slide", slide => JSON.stringify(slide.getBoundingClientRect()));
    await frame.waitForFunction(visible => { const { top, bottom, height } = document.getElementById("slide")!.getBoundingClientRect(); return height > 100 && top >= 0 && bottom <= visible; }, {}, visible)
      .catch(async () => assert.fail(`${name}: the slide is at ${await at()} of ${visible}`));
  };
  /** Opens the PDF by itself, or the page of a folder that has it. */
  const show = async (pdf: Buffer, folder?: string) => {
    const slug = await send(pdf, folder);
    await page.setViewport({ width: 874, height: 292, isMobile: true, hasTouch: true });
    await openPage(page, `${publicUrl}/s/${slug}`);
  };
  /** From that page to the PDF beside it. */
  const follow = async () => (await (await inside()).waitForSelector("a"))!.evaluate(link => link.click());
  return { page, phone, becomes, inside, press, slideIsWhole, show, follow };
}

test("a slide shows whole between a phone's browser bars, and only then does the artifact end above them", { timeout: 90_000 }, async t => {
  if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires isolated artifacts");
  const { page, phone, becomes, inside, press, slideIsWhole, show, follow } = await start(t);
  await show(deck(3));
  for (const [name, width, whole, visible] of [["turned, with bars", 874, 402, 292], ["turned, without", 874, 402, 402], ["upright, with bars", 402, 874, 734], ["upright, without", 402, 874, 874]] as const) {
    await phone(width, whole, visible);
    await becomes(whole, name);
    await press("#play");
    await becomes(visible, `${name}, Play`);
    await slideIsWhole(name, visible);
    await press("#shx");
    await becomes(whole, `${name}, Exit`);
  }

  await phone(874, 402, 292);
  await press("#play");
  await becomes(292, "before the phone turns");
  await phone(402, 874, 734);
  await becomes(734, "the phone has turned");
  // The page goes away in the middle of it, and never says that it has ended.
  await page.$eval(".fs-frame", frame => { (frame as HTMLIFrameElement).src += ""; });
  await becomes(874, "another page in the frame");
  await press("#play");
  await becomes(734, "Play again");

  await show(deck(3), pretends);
  await phone(874, 402, 292);
  await (await inside()).waitForSelector("[data-said]");
  await becomes(292, "a page that pretends");
  const say = async (detail: string) => (await inside()).evaluate(detail => { (window as unknown as { say(detail: string): void }).say(detail); }, detail);
  await say("exit");
  await becomes(402, "a page that pretends, exit");
  await say("enter");
  await becomes(292, "a page that pretends, again");
  await follow();
  await becomes(402, "the PDF beside that page");
  await press("#play");
  await becomes(292, "the PDF beside that page, Play");
  await slideIsWhole("the PDF beside that page, Play", 292);
  await press("#shx");
  await becomes(402, "the PDF beside that page, Exit");
});

test("the pages below stay at their place during Play, whatever the phone and its bars do", { timeout: 120_000 }, async t => {
  if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires isolated artifacts");
  const { phone, becomes, inside, press, show, follow } = await start(t);
  const rest = () => new Promise(resolve => setTimeout(resolve, 400));
  /** The page a quarter down the screen, and how far down in it. */
  const place = async () => (await inside()).evaluate(() => {
    const line = innerHeight / 4, sheet = [...document.querySelectorAll<HTMLElement>("canvas.pg")].find(each => each.getBoundingClientRect().bottom > line)!, { top, height } = sheet.getBoundingClientRect();
    return Number(sheet.dataset.page) + (line - top) / height;
  });
  const play = async (visible: number) => {
    await press("#play");
    await becomes(visible, "Play");
    const frame = await inside();
    await frame.waitForFunction(() => /\d+ \/ 14/.test(document.getElementById("shpg")!.textContent!));
    await rest();
    return frame.$eval("#shpg", label => Number.parseInt(label.textContent!));
  };
  const leave = async (whole: number) => {
    await press("#shx");
    await becomes(whole, "Exit");
    await rest();
  };
  const flat = [874, 402, 402], flatBars = [874, 402, 292], tall = [402, 874, 874], tallBars = [402, 874, 734];
  await show(deck(14));
  for (const [at, part, from, turns, other] of [
    ["one turn, always with bars", 0.735, flatBars, [tallBars]],
    ["the bars go while the phone is upright", 0.8, flat, [tallBars, tall, flat]],
    ["the same, with bars at both ends", 0.8, flatBars, [tallBars, tall, flatBars]],
    ["the same, with another slide chosen", 0.8, flatBars, [tallBars, tall, flatBars], "End"],
    ["the bars come back, near the top of the page", 0.02, flat, [tall, tallBars, flat]],
    ["one turn, a PDF in a folder", 0.735, flatBars, [tallBars]],
    ["no turn", 0.8, flatBars, []],
  ] as [string, number, number[], number[][], string?][]) {
    if (at.endsWith("folder")) {
      await show(deck(14), pretends);
      await follow();
    }
    await (await inside()).waitForSelector(".textLayer");
    await phone(...from as [number, number, number]);
    await becomes(from[1], at);
    await (await inside()).evaluate(part => {
      const { top, height } = document.querySelector('canvas.pg[data-page="7"]')!.getBoundingClientRect();
      scrollBy({ top: top + part * height - innerHeight / 4, behavior: "instant" });
    }, part);
    await rest();
    const before = await place();
    assert.equal(await play(from[2]), 7, at);
    if (other) {
      await (await inside()).evaluate(key => { dispatchEvent(new KeyboardEvent("keydown", { key })); }, other);
      await (await inside()).waitForFunction(() => document.getElementById("shpg")!.textContent === "14 / 14");
    }
    for (const to of turns) {
      await phone(...to as [number, number, number]);
      await becomes(to[2], at);
      await rest();
    }
    const [, whole, visible] = turns.at(-1) ?? from;
    await leave(whole);
    assert.ok(Math.abs(await place() - before) < 0.02, `${at}: from ${before} to ${await place()}`);
    for (const again of ["again", "a third time"]) {
      assert.equal(await play(visible), 7, `${at}, ${again}`);
      await leave(whole);
    }
    assert.ok(Math.abs(await place() - before) < 0.02, `${at}, in the end: from ${before} to ${await place()}`);
  }
  // Where a browser does not hold on to the page by itself, another zoom brings another page without a scroll.
  const shown = await (await inside()).evaluate(() => {
    document.documentElement.style.setProperty("overflow-anchor", "none");
    for (let step = 0; step < 3; step++) document.getElementById("zi")!.click();
    return Number([...document.querySelectorAll<HTMLElement>("canvas.pg")].find(each => each.getBoundingClientRect().bottom > innerHeight * 0.3)!.dataset.page);
  });
  assert.notEqual(shown, 7);
  assert.equal(await play(292), shown, "after a zoom");
});
