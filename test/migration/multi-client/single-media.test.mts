import assert from "node:assert/strict";
import test from "node:test";
import { openPage, openReaderMore, readerMenu, signInAs, startClientHarness } from "./fixture.mts";

/** A second of one colour, 32 by 18 pixels. */
const CLIP = "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAJuEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggE0TbuMU6uEHFO7a1OsggJY7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNjMuMTYuMTAwV0GNTGF2ZjYzLjE2LjEwMESJiECPQAAAAAAAFlSua9euAQAAAAAAAE7XgQFzxYjJ4oJV7gEz6JyBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhAvrwgDgkLCBILqBEpqBAlWwhFW5gQFV7oEA7AEAAAAAAAACAAASVMNn/HNzoGPAgGfImkWjh0VOQ09ERVJEh41MYXZmNjMuMTYuMTAwc3PWY8CLY8WIyeKCVe4BM+hnyKFFo4dFTkNPREVSRIeUTGF2YzYzLjI0LjEwMCBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAxLjAwMDAwMDAwMAAfQ7Z1QJ3ngQCjvIEAAIDQAgCdASogABIAAEcIhYWIhYSIAgICdaoD+AIIISmecP77aJf/PTNeYP8nP/25H+3I/25H/7bCAKOVgQDIALEBAAEQEAAYABhYL/QACHAAo5WBAZAAsQEAARAQABgAGFgv9AAIcACjlYECWACxAQABEBAAGAAYWC/0AAhwAKOVgQMgALEBAAEQEAAYABhYL/QACHAAHFO7a5G7j7OBALeK94EB8YIBtfCBAw==";
const PICTURE = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==";
/** A tenth of a second of silence. */
const sound = Buffer.alloc(44 + 800, 128);
sound.write("RIFF"); sound.writeUInt32LE(836, 4); sound.write("WAVEfmt ", 8); sound.writeUInt32LE(16, 16); sound.writeUInt16LE(1, 20); sound.writeUInt16LE(1, 22);
sound.writeUInt32LE(8000, 24); sound.writeUInt32LE(8000, 28); sound.writeUInt16LE(1, 32); sound.writeUInt16LE(8, 34); sound.write("data", 36); sound.writeUInt32LE(800, 40);

for (const mount of ["", "/migration"]) {
  test(`An uploaded picture, video or sound opens by itself at ${mount || "/"}`, { timeout: 90_000 }, async t => {
    if (process.env.RESLOPE_MULTI_CLIENT_URL) return t.skip("Requires an isolated package");
    const { browser, publicUrl } = await startClientHarness(t, mount), page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    await signInAs(page, publicUrl, "owner");
    for (const [name, tag, content] of [["Harbour view.png", "img", PICTURE], ["Clip.webm", "video", CLIP], ["Bell.wav", "audio", sound.toString("base64")]]) {
      const { slug, title } = await page.evaluate(async (base, name, content) => {
        const send = async (method: string, path: string, body?: BodyInit) => {
          const response = await fetch(base + "/api/v1/uploads" + path, { method, body, headers: typeof body === "string" ? { "content-type": "application/json" } : {} });
          if (!response.ok) throw Error(method + path + ": " + response.status);
          return response.json();
        };
        const { versionId } = await send("POST", "", JSON.stringify({ package: { source: "folder" } }));
        await send("PUT", `/${versionId}/files/${encodeURIComponent(name)}`, new Blob([Uint8Array.from(atob(content), char => char.charCodeAt(0))]));
        return send("POST", `/${versionId}/commit`, "{}");
      }, publicUrl, name, content);
      assert.equal(title, name);

      await openPage(page, publicUrl + "/s/" + slug);
      const frame = (await (await page.waitForSelector("iframe.fs-frame"))!.contentFrame())!, back = `${readerMenu} :has(> [data-package-directory])`;
      const plays = () => frame.waitForFunction(tag => {
        const shown = document.querySelector(tag);
        return shown instanceof HTMLImageElement ? shown.naturalWidth > 0 : shown instanceof HTMLMediaElement && shown.duration > 0 && shown.controls;
      }, {}, tag);
      await plays();
      for (const [value, color] of [["dark", "rgb(0, 0, 0)"], ["light", "rgb(244, 245, 241)"]]) {
        await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value }]);
        await frame.waitForFunction(color => getComputedStyle(document.body).backgroundColor === color, {}, color);
      }
      await openReaderMore(page);
      await page.locator(back).click();
      await frame.locator("#file-tree a").click();
      await plays();
    }
  });
}
