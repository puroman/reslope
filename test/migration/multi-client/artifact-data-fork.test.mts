import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { exec } from "../../../apps/api/test/fixture.mts";
import { openMcp } from "../../../apps/api/test/publication-fixture.mts";
import { openPage, openReaderMore, signedOutContext, startClientHarness } from "./fixture.mts";
import type { Page } from "puppeteer-core";

test("Fork copies only eligible data through the reader, editor and MCP", { timeout: 100_000 }, async t => {
  const { browser, publicUrl, owner: actor, directory } = await startClientHarness(t, "", { seedFeed: true });
  const reader = await browser.newPage();
  await openPage(reader, publicUrl + "/api/auth/login?return_to=%2F");
  await Promise.all([reader.waitForNavigation(), reader.locator('button[name=account][value=owner]').click()]);
  const call = (page: Page, path: string, body?: any, method = body === undefined ? "GET" : "POST") =>
    page.evaluate(async ({ path, body, method }: { path: string; body: any; method: any }) => {
      const response = await fetch(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: response.status, result: await response.json() };
    }, { path, body, method });
  const published = await call(reader, "/api/v1/publications", {
    title: "Launch checklist",
    html: "<title>Launch checklist</title><main style='margin:8vw;font:20px system-ui'><h1>Launch checklist</h1><p>Track shared launch milestones and review notes.</p></main>",
    visibility: "public", capabilities: { db: { rules: [{ path: "drafts/{self}" }] } },
  });
  assert.equal(published.status, 200);
  const { slug } = published.result;
  const source = publicUrl + "/s/" + slug;
  const endpoint = "/api/v1/artifacts/" + slug;
  const seed = await call(reader, endpoint + "/data/write", {
    action: "batch", writes: ["checklist/design", "checklist/review", "owners/names", "drafts/a/notes/one", "data/users"]
      .map(path => ({ action: "set", path, data: { done: true } })),
  });
  assert.equal(seed.status, 200);
  const capture = async (page: Page, name: string) => {
    if (process.env.FORK_SHOTS) await page.screenshot({ path: process.env.FORK_SHOTS + name + ".png" });
  };
  const dialog = '[role="dialog"]:has(.fork-data-choices)';
  const copyChoice = `${dialog} .ds-choice + .ds-choice`;
  const button = (label: string) => `::-p-aria([name="${label}"][role="button"])`;
  const menuItem = (label: string) => `::-p-aria([name="${label}"][role="menuitem"])`;

  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await reader.setViewport({ width, height, isMobile: width === 390, hasTouch: width === 390 });
    await openPage(reader, source);
    await openReaderMore(reader);
    await reader.locator(button("Save as new site")).click();
    await reader.waitForSelector(dialog, { visible: true });
    await reader.waitForSelector(copyChoice, { visible: true, timeout: 7000 }).catch(async error => {
      throw new Error(await reader.$eval(dialog, el => el.textContent), { cause: error });
    });
    assert.match(await reader.$eval(dialog, el => el.textContent), /Artifact data Beta.*3 readable documents · 2 collections/);
    assert.equal(await reader.$eval(dialog + ' .ds-choice:has([role="radio"][aria-checked="true"]) .ds-choice-title', el => el.textContent), "Start empty");
    await capture(reader, `after-${width}`);
    const shouldCopy = width === 390;
    if (shouldCopy) await reader.locator(copyChoice).click();
    const forkResponse = reader.waitForResponse(response => response.url().endsWith(endpoint + "/fork") && response.request().method() === "POST");
    await reader.locator(button("Create copy")).click();
    const reply = await forkResponse;
    assert.equal(reply.status(), 200, await reply.text());
    const copy = (await reply.json()).slug;
    await reader.waitForFunction(path => location.pathname === path, {}, "/s/" + copy);
    const copied = await call(reader, "/api/v1/artifacts/" + copy + "/data");
    assert.equal(copied.status, 200);
    assert.deepEqual(copied.result.collections, shouldCopy ? [{ path: "checklist", count: 2 }, { path: "owners", count: 1 }] : []);
  }

  const editor = await browser.newPage();
  await openPage(editor, source + "/edit");
  await editor.locator('.editor-bar-right button[aria-label="More"]').click();
  await editor.locator(menuItem("Save as new site")).click();
  await editor.waitForSelector(copyChoice, { visible: true });
  await editor.locator(button("Cancel")).click();
  await editor.waitForSelector(dialog, { hidden: true });

  const cliPath = fileURLToPath(new URL("../../../cli/bin/reslope.js", import.meta.url));
  const env = { RESLOPE_URL: publicUrl, RESLOPE_TOKEN: actor.token, RESLOPE_CONFIG_DIR: join(directory, "cli") };
  const remote = await openMcp(t, publicUrl, actor.token);
  const direct = await remote("fork", { slug, data: "copy" });
  assert.deepEqual((await call(editor, "/api/v1/artifacts/" + direct.slug + "/data")).result.collections,
    [{ path: "checklist", count: 2 }, { path: "owners", count: 1 }]);
  const cli = new Client({ name: "fork-cli-fixture", version: "1.0.0" });
  t.after(() => cli.close());
  await cli.connect(new StdioClientTransport({ command: process.execPath, args: [cliPath, "mcp"], env, stderr: "pipe" }));
  const bridged = await cli.callTool({ name: "reslope_fork", arguments: { slug, data: "copy" } });
  assert.equal(Boolean(bridged.isError), false, JSON.stringify(bridged));
  const cliCopy = JSON.parse((bridged.content as { text: string }[])[0].text);
  assert.equal((await call(editor, "/api/v1/artifacts/" + cliCopy.slug + "/data")).result.collections.length, 2);
  const defaultCopy = JSON.parse((await exec(process.execPath, [cliPath, "fork", slug, "--json"], { env: { ...process.env, ...env } })).stdout);
  assert.deepEqual((await call(editor, "/api/v1/artifacts/" + defaultCopy.slug + "/data")).result.collections, []);

  await openPage(editor, source);
  await openReaderMore(editor);
  await editor.locator(button("Data settings")).click();
  await editor.locator('[role="dialog"] input[type="checkbox"]').click();
  await editor.locator(button("Save settings")).click();
  await editor.waitForSelector('[role="dialog"]', { hidden: true });
  await openPage(editor, source);
  await openReaderMore(editor);
  await editor.locator(button("Save as new site")).click();
  await editor.waitForFunction(selector => document.querySelector(selector)?.textContent.includes(
    "The owner has turned off copying data for this site."), {}, dialog);
  assert.equal(await editor.$(copyChoice), null);
  await capture(editor, "after-disabled");
  assert.equal((await remote("fork", { slug, data: "copy" }, { error: true })).code, "data_copy_disabled");
  await editor.locator(button("Cancel")).click();

  const outsider = await signedOutContext(browser, publicUrl);
  try {
    const page = await outsider.newPage();
    await openPage(page, source);
    await openReaderMore(page);
    assert.ok(await page.$(button("Save as new site")));
    assert.equal(await page.$(button("Data settings")), null);
    assert.equal((await call(page, endpoint + "/fork", { data: "copy" })).status, 401);
    await page.locator(button("Save as new site")).click();
    const signIn = '[role="dialog"] a[href*="/api/auth/login"]';
    await page.waitForSelector(signIn, { visible: true, timeout: 7000 }).catch(async error => {
      const state = await page.evaluate(async endpoint => {
        const response = await fetch(endpoint + "?view=metadata&controls=reader");
        return { forkNeedsLogin: (await response.json()).forkNeedsLogin,
          dialogs: [...document.querySelectorAll(".ds-dialog")].map(el => el.textContent),
          toast: document.querySelector(".toast.show")?.textContent };
      }, endpoint);
      throw new Error(JSON.stringify(state), { cause: error });
    });
    assert.equal(await page.$eval(signIn, a => new URL(a.href).searchParams.get("return_to")), new URL(source).pathname);
    await openPage(page, publicUrl + "/api/auth/login?return_to=%2F");
    await Promise.all([page.waitForNavigation(), page.locator('button[name=account][value=team]').click()]);
    await openPage(page, source);
    await openReaderMore(page);
    assert.ok(await page.$(button("Save as new site")));
    assert.equal(await page.$(button("Data settings")), null);
    assert.equal((await call(page, endpoint + "/fork", { data: "copy" })).status, 403);
    await capture(page, "after-viewer");
    await page.locator(button("Save as new site")).click();
    await page.waitForSelector(dialog, { visible: true });
    await page.locator(button("Create copy")).click();
    await page.waitForFunction(path => location.pathname !== path && location.pathname.startsWith("/s/"), {}, new URL(source).pathname);
  } finally {
    await outsider.close();
  }
});
