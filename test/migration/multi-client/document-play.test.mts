import assert from "node:assert/strict";
import test from "node:test";
import { frameOf } from "../../../apps/web/test/chromium.mts";
import { buildCommentPdf } from "../../fixtures/comment-pdf.ts";
import { openPage, signInAs, startClientHarness } from "./fixture.mts";

/** As wide as a slide. */
const deck = Buffer.from(new TextDecoder().decode(buildCommentPdf(3)).replace("[0 0 612 792]", "[0 0 960 540]"));
/** Says what the document viewer says, and is none. */
const pretends = `<!doctype html><a href="talks/Deck.pdf">Deck</a><script>onload = () => setTimeout(() => {
  parent.postMessage({ artifactDocViewer: { event: "slideshow", detail: "enter" } }, "*"); document.body.dataset.said = "";
}, 100)</script>`;

test("a slide shows whole between a phone's browser bars, and only then does the artifact end above them", { timeout: 90_000 }, async t => {
  if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires isolated artifacts");
  const { browser, publicUrl } = await startClientHarness(t, ""), page = await browser.newPage();
  page.setDefaultTimeout(8000);
  // An iPhone gives a page no full screen, so its bars stay.
  await page.evaluateOnNewDocument(() => { Reflect.deleteProperty(Element.prototype, "requestFullscreen"); });
  await signInAs(page, publicUrl, "owner");
  const [deckSlug, folderSlug] = await page.evaluate(async (deck, pretends) => {
    const send = async (method: string, path: string, body: BodyInit) => {
      const response = await fetch("/api/v1" + path, { method, body, headers: typeof body === "string" ? { "content-type": "application/json" } : {} });
      if (!response.ok) throw Error(`${path}: ${response.status} ${await response.text()}`);
      return response.json();
    };
    const pdf = new File([Uint8Array.from(atob(deck), char => char.charCodeAt(0))], "Deck.pdf", { type: "application/pdf" }), form = new FormData();
    form.set("mode", "file");
    form.set("file", pdf);
    const { versionId } = await send("POST", "/uploads", JSON.stringify({ package: { source: "folder" } }));
    await send("PUT", `/uploads/${versionId}/files/index.html`, new Blob([pretends]));
    await send("PUT", `/uploads/${versionId}/files/talks/Deck.pdf`, new Blob([pdf]));
    return [(await send("POST", "/artifacts", form)).slug as string, (await send("POST", `/uploads/${versionId}/commit`, "{}")).slug as string];
  }, deck.toString("base64"), pretends);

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

  await page.setViewport({ width: 874, height: 292, isMobile: true, hasTouch: true });
  await openPage(page, `${publicUrl}/s/${deckSlug}`);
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

  await openPage(page, `${publicUrl}/s/${folderSlug}`);
  await phone(874, 402, 292);
  await (await inside()).waitForSelector("[data-said]");
  await becomes(292, "a page that pretends");
  await (await inside()).$eval("a", link => link.click());
  await becomes(402, "the PDF beside that page");
  await press("#play");
  await becomes(292, "the PDF beside that page, Play");
  await slideIsWhole("the PDF beside that page, Play", 292);
  await press("#shx");
  await becomes(402, "the PDF beside that page, Exit");
});
