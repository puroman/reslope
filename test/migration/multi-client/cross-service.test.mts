import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { feedAccounts } from "../../../apps/api/test/feed-fixture.mts";
import { openMcp } from "../../../apps/api/test/publication-fixture.mts";
import { installCli } from "./cli.mts";
import { approveDevice, assertPreviewFrame, mountPath, openPage, startClientHarness } from "./fixture.mts";
import { assertNativeOAuth } from "./native-oauth.mts";
import type { TestContext } from "node:test";
import type { Browser, Page } from "puppeteer-core";

const mounts = process.env.RESLOPE_MULTI_CLIENT_URL ? [mountPath(process.env.RESLOPE_MULTI_CLIENT_URL)] : ["", "/three-clients"];
const title = `Three client acceptance ${randomUUID().slice(0, 8)}`;
const first = { heading: "Written by the installed CLI", description: "Initial CLI description" };
const second = { heading: "Updated through remote MCP", description: "Revised MCP description" };
const content = (heading: string) => `<!doctype html><html lang="en"><head><title>${title}</title></head><body><h1>${heading}</h1></body></html>`;

async function assertBrowserArtifact(page: Page, publicUrl: string, slug: string, versionId: string, { heading, description }: { heading: string; description: any }) {
  const basePath = mountPath(publicUrl);
  assert.match(slug, /^[A-Za-z0-9_-]+$/);
  const artifact = `main [data-artifact-id="${slug}"]`;
  const detailPath = basePath + "/s/" + encodeURIComponent(slug);
  await openPage(page, publicUrl + "/?" + new URLSearchParams({ q: title, scope: "owned", view: "feed" }));
  await page.waitForSelector(".app-account .account-trigger > button");
  assert.equal(await page.$eval(".app-account .account-trigger > button", (element: any) => element.getAttribute("aria-label")),
    feedAccounts.owner.displayName);
  assert.equal(await page.$eval(".skip-link", (element: any) => element.getAttribute("href")), "#main");
  assert.ok(await page.$("main#main"));
  assert.equal(await page.$eval("main [data-result-count]", (output: any) => output.dataset.resultCount), "1");
  assert.equal(await page.$eval(artifact + " .lib-description", (element: any) => element.textContent.trim()), description);
  const link = artifact + ' a[aria-label="Open ' + title + '"]';
  assert.equal(await page.$eval(link, (anchor: any) => new URL(anchor.href).pathname), detailPath);
  await page.locator(link).click();
  await page.waitForFunction((expected: any) => window.location.pathname === expected, {}, detailPath);
  await page.waitForSelector("main [data-artifact-version]");
  assert.equal(await page.$eval("main h1", (element: any) => element.textContent.trim()), title);
  assert.equal(await page.$eval("main [data-artifact-description]", (element: any) => element.textContent.trim()), description);
  assert.equal(await page.$eval("main [data-artifact-version]", (element: any) => element.dataset.artifactVersion), versionId);

  await assertPreviewFrame(page, { publicUrl, slug, versionId, heading });
}

async function assertMcpArtifact(mcp: any, slug: string, versionId: string, { heading, description }: { heading: string; description: any }) {
  const [info, source] = await Promise.all([
    mcp("get_artifact", { slug, include: ["versions"] }),
    mcp("read", { slug, file: "index.html" }),
  ]);
  assert.equal(info.slug, slug);
  assert.equal(info.currentVersionId, versionId);
  assert.equal(info.version.id, versionId);
  assert.equal(info.title, title);
  assert.equal(info.access, "private");
  assert.equal(info.description, description);
  assert.equal(source.versionId, versionId);
  assert.equal(source.text, content(heading));
  return info.versions.map((version: any) => version.id);
}

async function exerciseClients(t: TestContext, { browser, directory, publicUrl, oidc, owner }: { browser: Browser; directory: string; publicUrl: string; oidc: any; owner: any }) {
  const cli = await installCli(directory, publicUrl);
  const page = await browser.newPage();
  await page.setExtraHTTPHeaders({ "accept-language": "en-US" });
  const userId = await approveDevice(t, page, cli, publicUrl, oidc);
  if (owner) assert.equal(userId, owner.id);

  const html = join(directory, "index.html");
  await writeFile(html, content(first.heading));
  const published = await cli.run("publish", html, "--title", title, "--description", first.description,
    "--visibility", "private", "--operation-key", randomUUID());
  const { slug, versionId: initialVersion } = published;
  assert.match(initialVersion, /\S+/);
  assert.equal(published.access, "private");
  assert.equal(published.siteUrl, publicUrl + "/s/" + encodeURIComponent(slug));

  const mcp = await openMcp(t, publicUrl, owner?.token ?? await cli.deviceToken());
  assert.deepEqual(await assertMcpArtifact(mcp, slug, initialVersion, first), [initialVersion]);
  await assertBrowserArtifact(page, publicUrl, slug, initialVersion, first);
  const unauthenticated = await fetch(published.siteUrl, { signal: AbortSignal.timeout(5000) });
  assert.equal(unauthenticated.status, 403);
  const deniedPage = await unauthenticated.text();
  assert.doesNotMatch(deniedPage, /<iframe\b/);
  const protectedApi = await fetch(publicUrl + "/api/v1/artifacts/" + encodeURIComponent(slug));
  assert.equal(protectedApi.status, 404);
  const unknown = await fetch(publicUrl + "/s/" + encodeURIComponent(slug + "-unknown"));
  assert.equal(unknown.status, 404);
  for (const privateValue of [title, first.description, initialVersion]) assert.ok(!deniedPage.includes(privateValue));

  const updated = await mcp("update", { slug, expected_version: initialVersion, html: content(second.heading),
    description: second.description, operation_key: randomUUID() });
  assert.equal(updated.slug, slug);
  assert.notEqual(updated.versionId, initialVersion);
  assert.deepEqual(await assertMcpArtifact(mcp, slug, updated.versionId, second), [updated.versionId, initialVersion]);
  await assertBrowserArtifact(page, publicUrl, slug, updated.versionId, second);
  const read = await cli.run("read", "--file", "index.html", "--", slug);
  assert.equal(read.versionId, updated.versionId);
  assert.equal(read.text, content(second.heading));
  return { cli, mcp, page, slug, initialVersion, updatedVersion: updated.versionId, siteUrl: published.siteUrl };
}

for (const mount of mounts) {
  test("installed CLI, remote MCP and signed-in Chromium share one standalone artifact at " + (mount || "/"), { timeout: 150_000 }, async t => {
    const stack = await startClientHarness(t, mount, { seedFeed: true });
    const { cli, mcp, page, slug, initialVersion, updatedVersion, siteUrl } = await exerciseClients(t, stack);
    if (!stack.managed) {
      t.diagnostic(`Retained private artifact ${siteUrl} (latest version ${updatedVersion})`);
      return;
    }

    const { publicUrl, gateway, web, database, owner, startWeb, oidc } = stack;
    assert.ok(gateway.traffic.some(({ pathname, backend }) => pathname === mount + "/api/v1/publications" && backend === "api"));
    await assertNativeOAuth(t, page.browserContext(), { publicUrl, ownerId: owner.id, slug, title });
    await web.stop();
    assert.equal((await fetch(publicUrl + "/", { signal: AbortSignal.timeout(3000) })).status, 502);
    const info = await cli.run("info", "--", slug);
    assert.equal(info.description, second.description);
    assert.equal(info.currentVersionId, updatedVersion);
    assert.deepEqual(info.versions.map((version: any) => version.id), [updatedVersion, initialVersion]);
    assert.deepEqual(await assertMcpArtifact(mcp, slug, updatedVersion, second), [updatedVersion, initialVersion]);
    const { rows: versions } = await database.pool.query(
      `SELECT v.id, s.current_version_id FROM versions v JOIN sites s ON s.id=v.site_id WHERE s.slug=$1 ORDER BY v.seq DESC`,
      [slug],
    );
    assert.deepEqual(versions, [updatedVersion, initialVersion].map(id => ({ id, current_version_id: updatedVersion })));

    await startWeb();
    await assertBrowserArtifact(page, publicUrl, slug, updatedVersion, second);
    assert.equal(oidc.exchanges, 1, "web restart keeps the same browser session");
  });
}
