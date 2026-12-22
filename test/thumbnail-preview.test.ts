import { createServer } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/lib/application/preview-file";
import { closeDbForTests } from "@/lib/db";
import { bundledPdfViewer, refreshDocumentWrapper } from "@/lib/documents/pages";
import { createSite } from "@/lib/sites";
import { stillPage } from "@/lib/viewing/still";

const flags = ["?thumb=1", "?__artifact_thumb=1"];
const fallback = "&lt;script&gt;probe()&lt;/script&gt;";
const bulletin = `<!doctype html><html><head>
  <style>h1{color:rgb(255, 0, 0)}</style>
  <script>localStorage.getItem('x')</script>
  <script src="app.js"></script><link rel="modulepreload" href="app.js">
  </head><body onload="throw Error('event')">
  <h1>Static preview</h1><noscript>${fallback}</noscript>
  <svg onload="alert(1)"><script>alert(1)</script></svg>
  <iframe srcdoc="<script>alert(1)</script>"></iframe><object data="child.html"></object>
  <meta http-equiv="refresh" content="0;url=child.html">
  <img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" onerror="alert(1)">
  </body></html>`;

function preview(slug: string, query = "") {
  const request = new Request(`https://preview.test/api/preview/${slug}${query}`);
  return GET(request, { params: Promise.resolve({ slug }) });
}

async function publish(input: Parameters<typeof createSite>[0]) {
  vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "public");
  const { site } = await createSite(input, {});
  return site.slug;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  await closeDbForTests();
});

describe("What the preview route puts on a feed card", () => {
  it.each(flags)("a missing site leaves the card blank for %s", async query => {
    const response = await preview("no-such-slug", query);
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("the reader gets the reason for a missing site", async () => {
    for (const flag of flags) {
      const card = await preview("no-such-slug", flag);
      expect(card.status).toBe(404);
      expect(await card.text()).toBe("");
    }
    const response = await preview("no-such-slug");
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("not found");
  });

  it("keeps the reader's sandbox, base and styles while leaving active content to the full page", async () => {
    const slug = await publish({ mode: "paste", html: bulletin });
    const full = await preview(slug);
    const card = await preview(slug, "?thumb=1");
    expect(card.status).toBe(200);
    const policy = full.headers.get("content-security-policy");
    expect(policy).toBeTruthy();
    expect(card.headers.get("content-security-policy")).toBe(policy);
    const body = await card.text();
    for (const visible of ["Static preview", "<style>", "<base href="]) expect(body).toContain(visible);
    expect(body).not.toMatch(/<script|onload=|onerror=|<iframe|<object|http-equiv|modulepreload/i);
    expect(await full.text()).toContain("localStorage.getItem");
  });
});

describe("Static HTML", () => {
  it("keeps the fallback and link label through malformed and nested markup", () => {
    const body = stillPage([
      "<noscript><script>alert(1)</script><b>Fallback</b></noscript>",
      '<template><SCRIPT src="x"></SCRIPT></template>',
      '<a href="java&#x09;script:alert(1)" onclick="alert(1)">link</a>',
    ].join(""));
    expect(body).toContain("Fallback");
    expect(body).toContain(">link</a>");
    expect(body).not.toMatch(/<script|onclick|javascript|href=/i);
  });

  it.each([
    '<link rel="preload" as="script" href="app.js">',
    '<link rel="alternate prefetch" href="child.html">',
    '<embed src="child.html">',
  ])("omits %s", markup => {
    expect(stillPage(markup)).not.toMatch(/<link|<embed/i);
  });

  it("displays escaped source as text inside noscript", () => {
    const body = stillPage(`<body><noscript>${fallback}</noscript></body>`);
    expect(body).toContain(fallback);
    expect(body).not.toContain("<script>");
  });

  it("prevents a tall card from scrolling", () => {
    expect(stillPage("<p>tall</p>")).toMatch(/<head><style>html,body\{overflow:hidden!important;[^<]*<\/style><\/head>/);
  });
});

describe("PDF covers", () => {
  function expectPoster(body: string, name: string) {
    expect(body).toContain('id="stage"><div');
    expect(body).toContain(name);
    expect(body).not.toContain('class="bar"');
    expect(body).not.toContain("<script");
  }

  it("the wrapper already contains a stage and escaped filename before the browser runs", () => {
    const viewer = bundledPdfViewer("", "report<&.pdf");
    const poster = refreshDocumentWrapper("", viewer, true)!;
    expectPoster(stillPage(poster), "report&lt;&amp;.pdf");
  });

  it.each(flags)("the route supplies the poster for %s", async query => {
    const bytes = new TextEncoder().encode("%PDF-1.7 fake");
    const slug = await publish({ mode: "file", filename: "report.pdf", bytes });
    const response = await preview(slug, query);
    expect(response.status).toBe(200);
    expectPoster(await response.text(), "report.pdf");
  });
});

it.skipIf(process.env.THUMBNAIL_BROWSER !== "1")("Chrome shows the card silently and blocks the original scripts in the same sandbox", async ({ onTestFinished }) => {
  const slug = await publish({ mode: "paste", html: bulletin });
  const server = createServer(async (request, response) => {
    if (!request.url?.startsWith("/api/preview/")) {
      response.setHeader("content-type", "text/html");
      response.end(`<iframe sandbox="" src="/api/preview/${slug}?__artifact_thumb=1"></iframe>`);
      return;
    }
    const resource = await GET(new Request("http://127.0.0.1" + request.url), { params: Promise.resolve({ slug }) });
    response.writeHead(resource.status, Object.fromEntries(resource.headers));
    response.end(await resource.text());
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing card server port");

  const { default: puppeteer } = await import("puppeteer-core");
  const browser = await puppeteer.launch({
    executablePath: process.env.E2E_CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true, args: process.env.CI ? ["--no-sandbox"] : [],
  });
  onTestFinished(() => browser.close());
  const page = await browser.newPage();
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(String(error)));
  page.on("console", line => { if (line.type() === "error") errors.push(line.text()); });
  const log = await page.createCDPSession();
  await log.send("Log.enable");
  log.on("Log.entryAdded", ({ entry }) => { if (entry.level === "error") errors.push(entry.text); });

  await page.goto("http://127.0.0.1:" + address.port, { waitUntil: "networkidle0" });
  const card = page.frames().find(frame => frame.url().includes("/api/preview/"))!;
  expect(await page.$eval("iframe", frame => frame.getAttribute("sandbox"))).toBe("");
  expect(await card.evaluate(() => {
    try { return Boolean(parent.document); } catch { return false; }
  })).toBe(false);
  expect(await card.$eval("h1", heading => [heading.textContent, getComputedStyle(heading).color]))
    .toEqual(["Static preview", "rgb(255, 0, 0)"]);
  expect(await card.$eval("noscript", node => node.textContent)).toBe("<script>probe()</script>");
  expect(await card.$$("script")).toHaveLength(0);
  expect(errors).toEqual([]);

  await page.$eval("iframe", frame => { frame.src = frame.src.split("?")[0]; });
  await page.waitForNetworkIdle();
  expect(errors).toEqual(expect.arrayContaining([expect.stringContaining("Blocked script execution")]));
});
