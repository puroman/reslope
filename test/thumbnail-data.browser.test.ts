import { once } from "node:events";
import { updateSiteVisibility } from "./fixtures/stored";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { launch, type Browser } from "puppeteer-core";
import sharp from "sharp";
import { expect, it, vi } from "vitest";
import { previewRoutes } from "../apps/api/src/http/preview-routes";
import { opaqueViewerId } from "@/lib/data/levels";
import { getDataStore } from "@/lib/data/store";
import { closeDbForTests } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createId } from "@/lib/metadata-model";
import { createSite, editSite } from "@/lib/sites";
import { flushThumbnailsForTests, readThumbnail, renderThumbnail } from "@/lib/thumbnails";
import { testAudit } from "./helpers";
import { deferred } from "./fixtures/artifact-data-store";
import { isolatePostgres } from "./fixtures/isolated-postgres";

isolatePostgres();

function pageHtml(privatePath: string, selfPath: string) {
  return `<!doctype html><style>body{margin:0;background:white}.row{width:1280px;height:100px;font:36px sans-serif;color:black}</style>
<script>
const ready = window.reslope.use("db");
addEventListener("DOMContentLoaded", async () => {
  const db = await ready;
  function paint(id, label, color) {
    const el = document.getElementById(id);
    el.textContent = label;
    el.style.background = color;
  }
  if (!db) { paint("doc", "Static fallback", "#235ee9"); return; }
  const [open, hidden, own, privateRow, list, query, observed, user, permissions, denied] = await Promise.all([
    db.doc("rows/visible").get(), db.doc("rows/admin").get(),
    db.doc(${JSON.stringify(selfPath)}).get(), db.doc(${JSON.stringify(privatePath)}).get(),
    db.collection("rows").get(),
    db.collection("rows").where("score", ">=", 1).orderBy("score").get(),
    new Promise((resolve, reject) => {
      const unsubscribe = db.collection("rows").onSnapshot(snapshot => {
        unsubscribe();
        resolve(snapshot);
      }, reject);
    }),
    window.reslope.use("user"), window.reslope.use("permissions"),
    db.doc("rows/visible").set({score: 99}).then(() => false, error => error.code === "not_granted"),
  ]);
  for (const [id, row] of [["doc", open], ["list", list.docs[0]], ["query", query.docs[0]], ["observed", observed.docs[0]]]) {
    if (row?.exists) paint(id, row.data().label, row.data().color);
  }
  if (hidden.exists || own.exists || privateRow.exists || list.size > 1 || query.size > 1 || observed.size > 1 ||
      user || permissions || !denied || window.origin !== "null") paint("private", "Restricted", "#e10000");
});
</script>
<div class="row" id="doc"></div><div class="row" id="list"></div>
<div class="row" id="query"></div><div class="row" id="private"></div><div class="row" id="observed"></div>`;
}

async function pixels(bytes: Uint8Array) {
  const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  expect([info.width, info.height]).toEqual([1280, 800]);
  return [50, 150, 250, 350, 450].map(y => {
    const start = (y * info.width + 1000) * info.channels;
    return Array.from(data.subarray(start, start + 3));
  });
}

function expectColors(actual: number[][], expected: number[][]) {
  for (const [i, rgb] of expected.entries()) {
    expect(actual[i].map((channel, j) => Math.abs(channel - rgb[j])).every(delta => delta < 12), JSON.stringify(actual)).toBe(true);
  }
}

for (const mount of ["", "/migration"]) {
  it.skipIf(!process.env.E2E_CHROME)(`captures authorized data pixels and static fallbacks at ${mount || "/"}`, async () => {
    const app = new Hono();
    let browser: Browser | undefined;
    const captureUrls: string[] = [];
    let failCapture = false;
    let pauseNext: { captured: ReturnType<typeof deferred>; resume: ReturnType<typeof deferred> } | undefined;
    app.post("/forms/chromium/screenshot/url", async c => {
      const form = await c.req.formData();
      const url = String(form.get("url"));
      captureUrls.push(url);
      if (failCapture) return c.text("Renderer offline", 503);
      if (!browser) throw new Error("Chromium is unavailable");
      const pause = pauseNext;
      pauseNext = undefined;
      const context = await browser.createBrowserContext();
      try {
        const page = await context.newPage();
        await page.setViewport({ width: Number(form.get("width")), height: Number(form.get("height")) });
        const response = await page.goto(url, { waitUntil: "load" });
        expect(response?.status()).toBe(200);
        const expression = form.get("waitForExpression");
        if (expression) await page.waitForFunction(String(expression));
        await page.waitForNetworkIdle({ idleTime: 1000 });
        const bytes = Buffer.from(await page.screenshot({ type: "webp" }));
        if (pause) {
          pause.captured.resolve();
          await pause.resume.promise;
        }
        return c.body(bytes);
      } finally {
        await context.close();
      }
    });
    app.route(mount || "/", previewRoutes(mount));
    const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
    try {
      if (!server.listening) await once(server, "listening");
      const { port } = server.address() as AddressInfo;
      const origin = `http://127.0.0.1:${port}`;
      vi.stubEnv("RESLOPE_BASE_PATH", mount);
      vi.stubEnv("RESLOPE_THUMBNAIL_SOURCE_URL", origin);
      vi.stubEnv("RESLOPE_PUBLIC_URL", "https://public.artifacts.test");
      vi.stubEnv("RESLOPE_GOTENBERG_URL", "");
      vi.stubEnv("RESLOPE_CSP_CONNECT_SRC", "https://other.example");
      browser = await launch({
        executablePath: process.env.E2E_CHROME!,
        args: process.env.E2E_CHROME_NO_SANDBOX === "1" ? ["--no-sandbox"] : [],
        headless: true,
      });
      const owner = await upsertUser({
        authProvider: "test", providerSubject: createId("owner"), email: "owner@thumbnail.test", emailVerified: true,
      });
      const ownerId = await opaqueViewerId(owner.tenantId!, owner.id);
      const privatePath = `data/users/${ownerId}/settings`;
      const selfPath = `personal/${ownerId}`;
      const html = pageHtml(privatePath, selfPath);
      const { site, version } = await createSite({ mode: "paste", html, capabilities: {
        db: { rules: [{ path: "rows/admin", read: "admin" }, { path: "personal/{self}", read: "self" }] },
        user: { scopes: ["email", "profile"] },
      } }, { ownerId: owner.id, tenantId: owner.tenantId ?? undefined });
      await getDataStore().write(site.id, {
        updatedBy: ownerId, requireVersion: false,
        writes: ["rows/visible", "rows/admin", selfPath, privatePath].map(path => ({
          action: "set", path, data: {
            score: 42, label: path === "rows/visible" ? "Revenue 42" : "Restricted row",
            color: path === "rows/visible" ? "#00d26a" : "#e10000",
          },
        })),
      });
      await updateSiteVisibility(site.id, "private");
      const imageUrl = `${origin}${mount}/api/thumbnails/${site.slug}?v=${version.id}`;
      expect((await fetch(imageUrl)).status).toBe(404);
      vi.stubEnv("RESLOPE_GOTENBERG_URL", origin);
      expect(await renderThumbnail(site.id, version.id)).toBe("ready");
      const capture = await readThumbnail(site.id);
      expect(capture?.dataCapture).toBe(true);
      const green = [0, 210, 106], white = [255, 255, 255];
      expectColors(await pixels(capture!.bytes), [green, green, green, white, green]);
      expect((await getDataStore().get(site.id, "rows/visible"))?.data.score).toBe(42);
      const originalCaptureUrl = captureUrls[0];
      expect(new URL(originalCaptureUrl).pathname).toContain(`${mount}/api/thumbnail-render/`);

      const overlap = { captured: deferred(), resume: deferred() };
      pauseNext = overlap;
      const pending = renderThumbnail(site.id, version.id);
      try {
        await Promise.race([overlap.captured.promise, pending.then(() => {
          throw new Error("The capture did not reach the overlap checkpoint");
        })]);
        await getDataStore().write(site.id, {
          writes: [{ action: "set", path: "rows/visible", data: { score: 7, label: "Revenue 7", color: "#ea7127" } }],
        });
        expect(await readThumbnail(site.id)).toBeNull();
        expect((await fetch(originalCaptureUrl)).status).toBe(404);
        expect(await renderThumbnail(site.id, version.id)).toBe("ready");
      } finally {
        overlap.resume.resolve();
      }
      expect(await pending).toBe("skipped");
      const orange = [234, 113, 39];
      expectColors(await pixels((await readThumbnail(site.id))!.bytes), [orange, orange, orange, white, orange]);
      const latestCaptureUrl = captureUrls.at(-1)!;

      failCapture = true;
      const edited = await editSite(site.slug, { content: html, capabilities: {
        db: { rules: [{ path: "", read: "admin" }] },
      } }, testAudit());
      if (!edited || !("version" in edited)) throw new Error("edit did not create a version");
      await flushThumbnailsForTests();
      await updateSiteVisibility(site.id, "public");
      expect(await readThumbnail(site.id)).toBeNull();
      expect((await fetch(imageUrl)).status).toBe(404);
      expect((await fetch(latestCaptureUrl)).status).toBe(404);
      await flushThumbnailsForTests();

      failCapture = false;
      expect(await renderThumbnail(site.id, edited.version.id)).toBe("ready");
      const replacement = await fetch(imageUrl);
      expect(replacement.status).toBe(200);
      expect(replacement.headers.get("cache-control")).toBe("private, no-store");
      expectColors(await pixels(new Uint8Array(await replacement.arrayBuffer())), [white, white, white, white, white]);

      const blue = [35, 94, 233];
      const ordinary = await createSite({ mode: "paste", html: "<body style='background:#235ee9'></body>" });
      await flushThumbnailsForTests();
      expectColors(await pixels((await readThumbnail(ordinary.site.id))!.bytes), [blue, blue, blue, blue, blue]);
      expect(new URL(captureUrls.at(-1)!).pathname).toContain(`${mount}/api/preview/`);
    } finally {
      await flushThumbnailsForTests();
      await browser?.close();
      await new Promise<void>(resolve => server.close(() => resolve()));
      vi.unstubAllEnvs();
      await closeDbForTests();
    }
  });
}
