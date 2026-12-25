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

test("Fork copies only eligible data through the API, the command line and MCP", { timeout: 100_000 }, async t => {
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
  const button = (label: string) => `::-p-aria([name="${label}"][role="button"])`;
  const menuItem = (label: string) => `::-p-aria([name="${label}"][role="menuitem"])`;

  for (const shouldCopy of [false, true]) {
    const fork = await call(reader, endpoint + "/fork", shouldCopy ? { data: "copy" } : {});
    assert.equal(fork.status, 200);
    const copy = fork.result.slug;
    const copied = await call(reader, "/api/v1/artifacts/" + copy + "/data");
    assert.equal(copied.status, 200);
    assert.deepEqual(copied.result.collections, shouldCopy ? [{ path: "checklist", count: 2 }, { path: "owners", count: 1 }] : []);
  }

  const cliPath = fileURLToPath(new URL("../../../cli/bin/reslope.js", import.meta.url));
  const env = { RESLOPE_URL: publicUrl, RESLOPE_TOKEN: actor.token, RESLOPE_CONFIG_DIR: join(directory, "cli") };
  const remote = await openMcp(t, publicUrl, actor.token);
  const direct = await remote("fork", { slug, data: "copy" });
  assert.deepEqual((await call(reader, "/api/v1/artifacts/" + direct.slug + "/data")).result.collections,
    [{ path: "checklist", count: 2 }, { path: "owners", count: 1 }]);
  const cli = new Client({ name: "fork-cli-fixture", version: "1.0.0" });
  t.after(() => cli.close());
  await cli.connect(new StdioClientTransport({ command: process.execPath, args: [cliPath, "mcp"], env, stderr: "pipe" }));
  const bridged = await cli.callTool({ name: "reslope_fork", arguments: { slug, data: "copy" } });
  assert.equal(Boolean(bridged.isError), false, JSON.stringify(bridged));
  const cliCopy = JSON.parse((bridged.content as { text: string }[])[0].text);
  assert.equal((await call(reader, "/api/v1/artifacts/" + cliCopy.slug + "/data")).result.collections.length, 2);
  const defaultCopy = JSON.parse((await exec(process.execPath, [cliPath, "fork", slug, "--json"], { env: { ...process.env, ...env } })).stdout);
  assert.deepEqual((await call(reader, "/api/v1/artifacts/" + defaultCopy.slug + "/data")).result.collections, []);

  await openPage(reader, source);
  await openReaderMore(reader);
  await reader.locator(menuItem("Copying data")).click();
  await reader.locator('[role="dialog"] input[type="checkbox"]').click();
  await reader.locator(button("Save settings")).click();
  await reader.waitForSelector('[role="dialog"]', { hidden: true });
  assert.equal((await remote("fork", { slug, data: "copy" }, { error: true })).code, "data_copy_disabled");

  const outsider = await signedOutContext(browser, publicUrl);
  try {
    const page = await outsider.newPage();
    await openPage(page, source);
    await openReaderMore(page);
    assert.equal(await page.$(menuItem("Copying data")), null);
    assert.equal((await call(page, endpoint + "/fork", { data: "copy" })).status, 401);
    await openPage(page, publicUrl + "/api/auth/login?return_to=%2F");
    await Promise.all([page.waitForNavigation(), page.locator('button[name=account][value=team]').click()]);
    await openPage(page, source);
    await openReaderMore(page);
    assert.equal(await page.$(menuItem("Copying data")), null);
    assert.equal((await call(page, endpoint + "/fork", { data: "copy" })).status, 403);
    await capture(page, "after-viewer");
    assert.equal((await call(page, endpoint + "/fork", {})).status, 200);
  } finally {
    await outsider.close();
  }
});
