import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Browser, Page } from "puppeteer-core";
import type { openMcp } from "../../../apps/api/test/publication-fixture.mts";
import type { installCli } from "./cli.mts";
import { assertPreviewFrame, mountPath, openPage, type PreviewExpectation } from "./fixture.mts";

function shareAddress(result: { url: string; token: string }, publicUrl: string) {
  const url = new URL(result.url);
  assert.ok(result.token);
  assert.equal(url.origin, new URL(publicUrl).origin);
  assert.equal(url.pathname, `${mountPath(publicUrl)}/v/${encodeURIComponent(result.token)}`);
  return url;
}

async function readShare(page: Page, url: URL) {
  const response = await openPage(page, url.href);
  const headers = response.headers();
  assert.match(headers["cache-control"], /\bprivate\b/);
  assert.match(headers["cache-control"], /\bno-store\b/);
  assert.match(headers["x-robots-tag"], /\bnoindex\b/);
}

async function versionShown(page: Page, expected: string) {
  const id = await page.$eval("main [data-artifact-version]", element => (element as HTMLElement).dataset.artifactVersion);
  assert.equal(id, expected);
}

async function assertSharedPreview(page: Page, expected: PreviewExpectation) {
  await versionShown(page, expected.versionId);
  // The server renders the target. The reader sets src during hydration to include the URL fragment.
  const target = await page.$eval("main iframe[data-preview-src]", frame => frame.dataset.previewSrc);
  const params = new URL(target!, page.url()).searchParams;
  assert.equal(params.get("__artifact_version"), expected.versionId);
  assert.equal(params.get("__artifact_share"), expected.shareToken);

  await page.setJavaScriptEnabled(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("main iframe[aria-label][src]");
  await assertPreviewFrame(page, expected);
  await page.setJavaScriptEnabled(false);
}

export async function submitPasscode(page: Page, code: string) {
  const form = "main form:has(input[name='passcode'])";
  await page.waitForSelector(form);
  await page.type(`${form} input[name='passcode']`, code);
  const [navigation] = await Promise.all([
    page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click(`${form} button[type='submit']`),
  ]);
  assert.equal(navigation?.status(), 200);
}

export async function assertShareFlow({ browser, cli, mcp, publicUrl, slug, versionId, title, html, heading }: {
  browser: Browser; cli: Awaited<ReturnType<typeof installCli>>; mcp: Awaited<ReturnType<typeof openMcp>>;
  publicUrl: string; slug: string; versionId: string; title: string; html: string; heading: string;
}) {
  const pinned = await cli.run("access", "links", "create", "--policy", "public", "--version-id", versionId, "--", slug);
  const publicLink = shareAddress(pinned, publicUrl);
  assert.equal(pinned.share.policy, "public");

  const revisedHeading = "New current version behind the fixed share";
  const revisedHtml = html.replace(heading, revisedHeading);
  const updated = await mcp("update", { slug, expected_version: versionId, html: revisedHtml, operation_key: randomUUID() });
  assert.equal(updated.slug, slug);
  assert.notEqual(updated.versionId, versionId);
  const official = await mcp("set_official", { slug, version_id: versionId });
  assert.equal(official.officialVersionId, versionId);
  assert.equal(official.currentVersionId, updated.versionId);

  const protectedShare = await cli.run("access", "links", "create", "--policy", "passcode", "--", slug);
  const protectedLink = shareAddress(protectedShare, publicUrl);
  assert.equal(protectedShare.share.policy, "passcode");
  assert.ok(protectedShare.passcode, "the CLI returns the generated passcode once");
  const anonymous = await browser.createBrowserContext();
  try {
    const reader = await anonymous.newPage();
    await reader.setExtraHTTPHeaders({ "accept-language": "en-US" });
    await reader.setJavaScriptEnabled(false);
    await readShare(reader, publicLink);
    assert.equal(await reader.$eval("main h1", element => element.textContent), title);
    await assertSharedPreview(reader, { publicUrl, slug, versionId, heading, shareToken: pinned.token });
    const main = await reader.goto(`${publicUrl}/s/${encodeURIComponent(slug)}`, { waitUntil: "domcontentloaded" });
    assert.equal(main?.status(), 403, "the independent public link does not make the main artifact public");
    assert.equal(await reader.$("main iframe"), null);
    assert.equal(await reader.$("main [data-artifact-version]"), null);

    const officialLink = new URL(protectedLink);
    officialLink.searchParams.set("version", versionId);
    await readShare(reader, officialLink);
    assert.equal(await reader.$eval("main h1", element => element.textContent), "Enter the passcode");
    assert.equal(await reader.$("main iframe"), null);
    await submitPasscode(reader, "incorrect-fixture-code");
    const retried = new URL(reader.url());
    assert.equal(retried.pathname, protectedLink.pathname);
    assert.equal(retried.searchParams.get("e"), "wrong");
    assert.equal(retried.searchParams.get("version"), versionId);
    assert.equal(await reader.$eval("main [role='alert']", element => element.textContent), "Incorrect passcode. Try again.");
    assert.equal(await reader.$("main iframe"), null);

    await submitPasscode(reader, protectedShare.passcode);
    assert.equal(new URL(reader.url()).href, officialLink.href);
    await assertSharedPreview(reader, { publicUrl, slug, versionId, heading, shareToken: protectedShare.token });
    await readShare(reader, protectedLink);
    await assertSharedPreview(reader, { publicUrl, slug, versionId: updated.versionId, heading: revisedHeading, shareToken: protectedShare.token });
    const cookies = await anonymous.cookies();
    assert.ok(cookies.some(({ name, httpOnly }) => name.startsWith("ah_pass_") && httpOnly));
    assert.ok(!cookies.some(({ name }) => name.endsWith("reslope_session")));

    for (const [link, id] of [[publicLink, pinned.share.id], [protectedLink, protectedShare.share.id]]) {
      await cli.run("access", "links", "revoke", "--", slug, id);
      await readShare(reader, link);
      assert.equal(await reader.$eval("main h1", element => element.textContent), "This link no longer works");
      assert.equal(await reader.$("main iframe"), null);
      assert.equal(await reader.$("main [data-artifact-version]"), null);
    }
  } finally {
    await anonymous.close();
  }
  const latest = await cli.run("read", "--file", "index.html", "--", slug);
  assert.equal(latest.versionId, updated.versionId);
  assert.equal(latest.text, revisedHtml);
  return updated.versionId;
}
