import { createRequire } from "node:module";
import { expect, it, onTestFinished } from "vitest";
import { openFile, type OpenVersion } from "@/lib/viewing/files";
import { fetchOffer, offered, watchOffers } from "../apps/mobile/src/page-files";

// jsdom brings no types.
const { JSDOM } = createRequire(import.meta.url)("jsdom") as { JSDOM: new (html: string, options: object) => { window: Window & typeof globalThis } };

// A folder without shared data is opened by itself in the phone's web view. The app's two scripts run here in the server's own page.
const root = "/api/preview/trip~key/", server = "https://hub.example", folders = [`${server}/api/preview/trip~new/`, server + root];
const links = `<a id="zip" href="../all%20b%C3%A9.zip" download><b>Everything</b></a><a id="plain" href="../notes.txt">Notes</a>
<a id="other" href="/api/preview/other~key/a.zip" download>Other</a><a id="away" href="https://news.example/a.zip" download>Away</a><a id="made" href="blob:null/1" download>Made</a><a id="taken" href="../a.zip" download>Taken</a><a id="empty" download>Empty</a>`;

async function open({ packaged = true, change = (html: string) => html } = {}) {
  const bytes = Buffer.from(`<!doctype html><html><head></head><body>${links}</body></html>`), path = "docs/page.html";
  const { body } = await openFile({
    kind: "folder", entry: path, capabilities: {}, packageMeta: packaged ? { files: [{ path, size: bytes.length }] } as OpenVersion["packageMeta"] : undefined,
    files: { stat: async () => "file", size: async () => bytes.length, read: async () => bytes, readRange: async () => ({ bytes, total: bytes.length }), digest: async () => undefined },
  }, { path: path.split("/"), root, mount: "", reader: server, navigation: true, forApp: true });
  const { window: page } = new JSDOM(change(body as string), { url: `${server}${root}${path}`, runScripts: "outside-only" });
  onTestFinished(() => page.close());
  const run = (script: string) => page.eval(script) as unknown, came = () => { const said = run(fetchOffer); return said === undefined ? undefined : JSON.parse(said as string) as unknown; };
  /** Whether the page was kept from following the link, and what the app then learns. */
  const press = (selector: string, options: MouseEventInit = {}) => {
    const event = new page.MouseEvent("click", { bubbles: true, cancelable: true, composed: true, ...options });
    // JSDOM would only complain that it cannot go anywhere.
    let kept = false;
    page.addEventListener("click", each => { kept = each.defaultPrevented; each.preventDefault(); }, { once: true });
    page.document.querySelector(selector)!.dispatchEvent(event);
    return [kept, came()];
  };
  return { page, run, press, came };
}

it("tells the app the address of the file that a tapped link offers, once", async () => {
  const { run, press, came } = await open();
  expect([run(watchOffers), came()]).toEqual(['{"files":true}', undefined]);
  // The app says it again after each load, also of a page that it knows.
  run(watchOffers);
  const [kept, said] = press("#zip b");
  expect([kept, said, came()]).toEqual([true, { file: `${server}${root}all%20b%C3%A9.zip` }, undefined]);
  expect(offered(said, folders)).toBe("all bé.zip");
});

it("leaves every other click to the page", async () => {
  const { page, run, press } = await open();
  run(watchOffers);
  for (const id of ["plain", "away", "made", "empty"]) expect([id, ...press(`#${id}`)]).toEqual([id, false, undefined]);
  expect(press("#zip", { altKey: true })).toEqual([false, undefined]);
  page.document.querySelector("#taken")!.addEventListener("click", event => event.preventDefault());
  expect(press("#taken")).toEqual([true, undefined]);
});

it("does nothing in a page that is no folder's, or whose server cannot send one file", async () => {
  for (const options of [{ packaged: false }, { change: (html: string) => html.replaceAll("artifact:file-download", "artifact:before") }]) {
    const { run, press } = await open(options);
    expect([run(watchOffers), ...press("#zip")]).toEqual([undefined, false, undefined]);
  }
});

it("forgets an offer that nobody fetched, and says nothing long", async () => {
  const { page, run } = await open();
  run(watchOffers);
  const offer = (page as unknown as { reslopeOffer: { file?: string; at?: number } }).reslopeOffer;
  Object.assign(offer, { file: "a", at: Date.now() - 2100 });
  expect([run(fetchOffer), offer.file]).toEqual([undefined, undefined]);
  Object.assign(offer, { file: "a".repeat(20_001), at: Date.now() });
  expect(run(fetchOffer)).toBeUndefined();
});

it("takes from the page only a file that a folder of the open artifact can have", () => {
  const file = (address: unknown) => offered({ file: address }, folders);
  expect([file(folders[0] + "data/a%26b.csv"), file(folders[1] + "a.csv?x#y"), offered({ files: true }, folders)]).toEqual(["data/a&b.csv", "a.csv", true]);
  for (const address of [undefined, 1, "", "a.csv", folders[0], folders[0] + ".env", folders[0] + "%2e%2e/secret", folders[0] + "a%2F..%2F..%2Fb", folders[0] + "..%5Cb", folders[0] + "a%E2%80%AEfdp.exe", folders[0] + "%zz",
    `${server}/api/preview/other~key/a.csv`, `${server}/api/v1/auth/me`, "https://evil.test/api/preview/trip~key/a.csv", `https://x@hub.example${root}a.csv`, "javascript:1"]) expect([address, file(address)]).toEqual([address, undefined]);
  for (const said of [null, [], "text", {}, { files: 1 }]) expect(offered(said, folders)).toBeUndefined();
});
