import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import sharp from "sharp";
import { installCli } from "./cli.mts";
import { approveDevice, startClientHarness } from "./fixture.mts";

const bot = { "user-agent": "Slackbot-LinkExpanding 1.0" };
const brandImage = "/brand/social.png";
function social(html: string) {
  const fields: Record<string, any> = Object.fromEntries([...html.matchAll(/<meta property="og:([^"]+)" content="([^"]*)"/g)]
    .map(([, field, value]) => [field, value]));
  fields.assertBrand = (base: string) => {
    assert.equal(fields.title, "Reslope");
    assert.equal(fields.image, base + brandImage);
  };
  return fields;
}

for (const mount of ["", "/migration"]) {
  test(`Public and protected link cards use the original access policy at ${mount || "/"}`, { timeout: 120_000 }, async t => {
    assert.ok(!process.env.RESLOPE_MULTI_CLIENT_URL, "Requires disposable storage and isolated sharing rules");
    const { browser, database, directory, oidc, publicUrl } = await startClientHarness(t, mount);

    const cli = await installCli(directory, publicUrl);
    const page = await browser.newPage();
    await approveDevice(t, page, cli, publicUrl, oidc);
    const ownerCookie = (await page.browserContext().cookies()).find(cookie => cookie.name === "reslope_session");
    assert.ok(ownerCookie?.httpOnly);
    const owner = { cookie: ownerCookie.name + "=" + ownerCookie.value };
    const file = join(directory, "social.html");
    const thumbnails = join(directory, "storage", "thumbnails");
    await mkdir(thumbnails, { recursive: true });
    const thumbnail = await sharp({ create: { width: 1280, height: 800, channels: 3, background: "#335677" } }).webp().toBuffer();
    async function publish(visibility: string) {
      const title = visibility === "public" ? "Synthetic public card" : "Synthetic protected card";
      const description = visibility === "public" ? "Public metadata from a fixture" : "Confidential fixture description";
      await writeFile(file, `<!doctype html><meta name="description" content="${description}"><h1>${title}</h1>`);
      const { slug, versionId } = await cli.run("publish", file, "--title", title, "--visibility", visibility, "--operation-key", randomUUID());
      // A first publication can install an automatic preview. Seed its actual revision,
      // as an image from a superseded preview must not appear on a link card.
      const { rows: [{ id, revision }] } = await database.pool.query(
        "SELECT s.id, COALESCE(p.revision, 0) AS revision FROM sites s LEFT JOIN site_previews p ON p.site_id=s.id WHERE s.slug=$1",
        [slug],
      );
      await writeFile(join(thumbnails, id), thumbnail);
      await database.pool.query(
        "INSERT INTO site_thumbnails(site_id, version_id, status, content_type, attempts, updated_at, preview_revision) VALUES($1,$2,'ready','image/webp',0,$3,$4)",
        [id, versionId, Date.now(), revision],
      );
      const imageKey = revision > 0 ? versionId + ".p" + revision : versionId;
      return { slug, versionId, imageKey, title, description, reader: publicUrl + "/s/" + slug };
    }

    const published = await publish("public");
    const privateSite = await publish("private");
    async function image(address: any) {
      const response = await fetch(address);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "public, max-age=300");
      assert.equal(response.headers.get("content-type"), "image/png");
      assert.match(response.headers.get("content-security-policy")!, /sandbox/);
      const png = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
      assert.deepEqual([png.width, png.height, png.format], [1200, 630, "png"]);
    }
    const uncredentialed = await fetch(published.reader, { headers: bot });
    assert.equal(uncredentialed.status, 200);
    const publicMeta = social(await uncredentialed.text());
    assert.equal(publicMeta.title, published.title);
    assert.equal(publicMeta.description, published.description);
    assert.equal(publicMeta.image, published.reader + "/og-image.png?v=" + published.imageKey);
    await image(publicMeta.image);

    const unfurl = await fetch(privateSite.reader, { headers: bot });
    assert.equal(unfurl.status, 200);
    const privateHtml = await unfurl.text();
    social(privateHtml).assertBrand(publicUrl);
    assert.doesNotMatch(privateHtml, /Synthetic protected card|Confidential fixture description|<iframe/);
    const authenticated = await fetch(privateSite.reader, { headers: owner });
    assert.equal(authenticated.status, 200);
    const ownerHtml = await authenticated.text();
    assert.match(ownerHtml, /<title>Synthetic protected card/);
    social(ownerHtml).assertBrand(publicUrl);
    assert.equal((await fetch(privateSite.reader + "/og-image.png", { headers: owner })).status, 404);

    for (const policy of ["public", "passcode"]) {
      const share = await page.evaluate(async ({ url, body }) => {
        const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        if (!response.ok) throw Error("Share fixture HTTP " + response.status);
        return response.json();
      }, { url: publicUrl + "/api/v1/artifacts/" + privateSite.slug + "/shares", body: { policy, mode: "view", versionId: privateSite.versionId } });
      assert.ok(share.token);
      const viewer = publicUrl + "/v/" + share.token;
      const viewed = await fetch(viewer, { headers: bot });
      assert.equal(viewed.status, 200);
      const shareHtml = await viewed.text();
      const shareMeta = social(shareHtml);
      if (policy === "public") {
        assert.equal(shareMeta.title, privateSite.title);
        assert.equal(shareMeta.image, viewer + "/og-image.png?v=" + privateSite.imageKey);
        await image(shareMeta.image);
      } else {
        shareMeta.assertBrand(publicUrl);
        assert.doesNotMatch(shareHtml, /Synthetic protected card|Confidential fixture description|<iframe/);
        assert.equal((await fetch(viewer + "/og-image.png", { headers: owner })).status, 404);
      }
    }

    await cli.run("access", "--", published.slug, "private");
    assert.equal((await fetch(publicMeta.image)).status, 404);
    for (const slug of [privateSite.slug, "missing-placeholder"]) {
      const response = await fetch(publicUrl + "/api/v1/artifacts/" + slug + "/claim", { method: "POST" });
      assert.equal(response.status, 410);
      assert.equal((await response.json()).code, "claim_disabled");
    }
  });
}
