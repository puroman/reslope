import assert from "node:assert/strict";
import test from "node:test";
import { generate, instanceStyles } from "@reslope/contracts/look";
import { openChromium } from "./chromium.mts";
import { startFixtureApi, startWeb } from "./fixtures.mts";
import { weak } from "./weak-text.mts";

const look = { color: "#1e3a8a", theme: "warm", mark: "M12 1L23 21H1ZM12 8L8 17H16Z" } as const;
const styles = instanceStyles(look);

test("a mounted installation uses its look in errors, offline pages and install icons", async t => {
  const api = await startFixtureApi(t);
  api.setLook(look);
  const base = await startWeb(t, api.apiUrl, { basePath: "/team" }) + "/team";
  const read = (path: string) => fetch(base + path);
  const error = await (await read("/missing")).text();
  assert.ok(error.includes(styles));
  assert.ok(error.includes("Sample Workspace"));
  api.setLook({});
  assert.ok(!(await (await read("/missing")).text()).includes(styles));
  api.setLook(look);
  const offline = await (await read("/launch/offline.js")).text();
  assert.ok(offline.includes(encodeURIComponent(look.mark)) && offline.includes("Sample Workspace"));
  const manifest = await (await read("/manifest.webmanifest")).json();
  assert.equal(manifest.name, "Sample Workspace");
  assert.ok((await (await read("/icon.svg")).text()).includes(look.mark));
  for (const path of ["/favicon.ico", ...manifest.icons.map((icon: { src: string }) => icon.src.slice("/team".length))]) {
    const response = await read(path);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(response.status, 200);
    if (path.endsWith(".png")) assert.equal(bytes.readUInt32BE(16), path === "/icon.png" ? 256 : 180);
    else assert.equal(bytes.readUInt16LE(2), 1);
    const tag = response.headers.get("etag")!;
    assert.equal((await fetch(base + path, { headers: { "if-none-match": tag } })).status, 304);
    api.setLook({});
    assert.notEqual((await read(path)).headers.get("etag"), tag);
    api.setLook(look);
  }
  await read("/");
  api.fail();
  assert.ok((await (await read("/")).text()).includes(styles));
});

test("a mark of its own costs no other page anything and is never beside text without a font", async t => {
  const api = await startFixtureApi(t);
  api.setDisplayName("Reslope");
  api.setLook({ mark: look.mark });
  const base = await startWeb(t, api.apiUrl), text = async (path: string) => (await fetch(base + path)).text();
  const asked = async (...paths: string[]) => {
    const before = api.requests.length;
    await Promise.all(paths.map(text));
    return api.requests.slice(before).filter(({ path }) => path.endsWith("/api/v1/instance")).length;
  };
  // The web server has no fonts, so it cannot draw the large card with the name.
  assert.ok((await text("/")).includes(`property="og:image" content="${base}/icon.png"`));
  // A missing artifact can still sign somebody in.
  assert.match(await text("/s/nothing-here"), /signInEnabled/);
  assert.equal(await asked("/launch/icons/blue-192.png", "/launch/icons/green-512.png", "/brand/social.png"), 0);
  assert.equal(await asked("/icon.svg", "/icon.png", "/favicon.ico"), 1);
  // An API that hangs does not hold up a look that is known.
  let free!: () => void;
  api.holdInstance(new Promise(resolve => { free = resolve; }));
  const start = performance.now();
  assert.ok((await text("/icon.svg")).includes(look.mark));
  assert.ok(performance.now() - start < 2000);
  free();
});

for (const theme of ["light", "dark"]) test(`navy and warm in ${theme}, with readable text on every page`, { timeout: 120_000 }, async t => {
  const api = await startFixtureApi(t, { readerFixture: true });
  api.setDisplayName("Harbor");
  api.setLook(look);
  api.routeWeb(await startWeb(t, api.apiUrl, { publicUrl: api.apiUrl }));
  const browser = await openChromium(t, { bar: true }), page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: theme }]);
  const colors = (css: string) => [...new Set([...css.matchAll(/--(?:brand|ring|sidebar-ring):\s*([^;]+);/g)].map(match => match[1]!))];
  const old = colors(generate().colors), expected = colors(generate({ accent: look.color, theme: look.theme }).colors);
  const failures: string[] = [];
  for (const [name, path, ready] of [
    ["sign-in", "/", "#signin-landing-title"], ["library", "/?scope=owned", "#feed-filters"], ["reader", "/s/q3", ".reader-bar"],
    ["inbox", "/inbox", "[data-inbox-list]"], ["settings", "/account", "main"],
  ] as const) {
    if (name === "library") await browser.setCookie({ name: "reslope_session", value: "member", domain: "127.0.0.1" });
    const response = await page.goto(api.apiUrl + path);
    const html = await response!.text();
    assert.ok(html.indexOf(styles) > html.lastIndexOf('rel="stylesheet"') && html.indexOf(styles) < html.indexOf("</head>"), name);
    await page.waitForSelector(ready);
    await page.waitForSelector("#web-state", { hidden: true });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await new Promise(resolve => setTimeout(resolve, 400));
    if (name === "library") assert.equal(await page.$eval(".brand-sparkle path", path => path.getAttribute("d")), look.mark);
    const stale = await page.evaluate(({ old, expected }) => {
      const probe = document.createElement("span");
      document.body.append(probe);
      const actual = (color: string) => { probe.style.color = color; return getComputedStyle(probe).color; };
      const before = old.map(actual), after = expected.map(actual);
      probe.remove();
      for (const node of document.querySelectorAll("*")) {
        const style = getComputedStyle(node);
        for (const key of ["--brand", "--ring", "--sidebar-ring"]) {
          if (!expected.includes(style.getPropertyValue(key).trim())) return [node.tagName, key, style.getPropertyValue(key), ...after];
        }
        for (const key of ["color", "background-color", "outline-color", "fill", "stroke", "border-color", "box-shadow"]) {
          if (before.some(value => style.getPropertyValue(key).includes(value))) return [node.tagName, key];
        }
      }
      return [];
    }, { old, expected });
    assert.deepEqual(stale, [], name);
    if (process.env.CONTRAST_PICTURES) await page.screenshot({ path: `${process.env.CONTRAST_PICTURES}/${name}-${theme}.png` });
    failures.push(...(await weak(page, "body")).map(line => name + " " + line));
  }
  assert.deepEqual(failures, []);
});
