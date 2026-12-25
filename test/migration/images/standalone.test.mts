import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { exec } from "../../../apps/api/test/fixture.mts";
import { openMcp } from "../../../apps/api/test/publication-fixture.mts";
import { hideReader, openChromium } from "../../../apps/web/test/chromium.mts";
import { assertAgentDocuments } from "../../../scripts/test-agent-documents.mjs";
import { assertGatewayRoutes } from "../../../scripts/test-gateway-routes.mjs";
import { installCli } from "../multi-client/cli.mts";
import { assertPreviewFrame } from "../multi-client/fixture.mts";
import type { TestContext } from "node:test";

const apiImage = process.env.RESLOPE_TEST_API_IMAGE || "reslope-api:ci";
const webImage = process.env.RESLOPE_TEST_WEB_IMAGE || "reslope-web:ci";
const token = "disposable-image-qualification-token";
const html = '<!doctype html><body style="background:#123456"><h1>Packaged artifact</h1></body>';
const docker = async (...args: string[]) => (await exec("docker", args, { timeout: 120_000 })).stdout.trim();

async function awaitReady(check: any, label: string) {
  for (let attempt = 0; attempt < 90; attempt++) {
    if (await check().catch(() => false)) return;
    await delay(500);
  }
  throw new Error("Timed out waiting for " + label);
}

async function startFixture(t: TestContext, prefix: any) {
  const name = "artifact-images-" + randomUUID().slice(0, 8);
  const containers = new Set<string>();
  const volumes: any[] = [];
  const network = name;
  const pg = name + "-pg";
  const api = name + "-api";
  const web = name + "-web";
  const gateway = name + "-gateway";
  const data = await mkdtemp(join(tmpdir(), "artifact-images-"));
  t.after(async () => {
    await Promise.all([...containers].map(container => docker("rm", "-f", "-v", container).catch(() => "")));
    await Promise.all(volumes.map(volume => docker("volume", "rm", volume)));
    await docker("network", "rm", network).catch(() => "");
    await rm(data, { recursive: true, force: true });
  });
  const start = async (container: any, args: any) => {
    containers.add(container);
    await docker("run", "--detach", "--name", container, "--network", network, ...args);
  };
  const describe = async (container: any) => {
    const state = await docker("inspect", "--format", "{{json .State}}", container);
    return state + "\n" + await docker("logs", container);
  };
  await docker("network", "create", network);
  await start(pg, ["--tmpfs", "/var/lib/postgresql", "-e", "POSTGRES_USER=fixture",
    "-e", "POSTGRES_PASSWORD=fixture", "postgres:18-alpine"]);
  await awaitReady(() => docker("exec", pg, "pg_isready", "-h", "127.0.0.1", "-U", "fixture"), "PostgreSQL");

  let port: string | undefined;
  async function startGateway() {
    const file = resolve("deploy/Gatewayfile");
    await start(gateway, ["-p", `127.0.0.1::4300`,
      "-e", `RESLOPE_BASE_PATH=${prefix}`, "-e", `API_UPSTREAM=${api}:4301`,
      "-e", `WEB_UPSTREAM=${web}:4300`,
      "-v", `${file}:/etc/caddy/Caddyfile:ro`,
      "-v", `${resolve("deploy/routes.caddy")}:/etc/caddy/routes.caddy:ro`,
      process.env.CADDY_IMAGE || "caddy:2-alpine"]);
    port = (await docker("port", gateway, "4300/tcp")).match(/^127\.0\.0\.1:(\d+)$/)?.[1];
    assert.ok(port, "Caddy must be exposed only on loopback");
    try {
      await awaitReady(async () => [200, 502].includes((await fetch("http://127.0.0.1:" + port + prefix + "/",
        { signal: AbortSignal.timeout(1000) })).status), "Caddy");
    } catch (error) {
      throw new Error(await describe(gateway), { cause: error });
    }
  }

  await startGateway();
  const origin = "http://127.0.0.1:" + port;
  const base = origin + prefix;
  const http = (path: string, { method = "GET", body, bytes, key, auth = false, headers: extra, at = base }: { method?: string; body?: any; bytes?: any; key?: string; auth?: boolean; headers?: any; at?: any } = {}) => {
    const headers = new Headers(extra);
    if (auth) headers.set("authorization", "Bearer " + token);
    if (body !== undefined) headers.set("content-type", "application/json");
    if (bytes) headers.set("content-type", "application/octet-stream");
    if (key) headers.set("idempotency-key", key);
    return fetch(at + path, {
      method, headers, body: bytes ?? JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout(10_000),
    });
  };

  async function newVolume(suffix: any) {
    const volume = name + "-" + suffix;
    await docker("volume", "create", volume);
    volumes.push(volume);
    return volume;
  }

  function apiEnv(database: any, volume: any) {
    return ["-v", volume + ":/data", "-e", `RESLOPE_PUBLIC_URL=${base}`,
      "-e", `RESLOPE_DATABASE_URL=postgres://fixture:fixture@${pg}:5432/${database}?sslmode=disable`,
      "-e", "RESLOPE_CREATE_POLICY=open", "-e", "RESLOPE_DEFAULT_VISIBILITY=public",
      "-e", "RESLOPE_RATE_LIMIT=off", "-e", "RESLOPE_OAUTH_DCR=on", "-e", "RESLOPE_PUBLISH_API_TOKEN=" + token];
  }
  async function startApi(database: any, volume: any, worker = "on") {
    await start(api, [...apiEnv(database, volume), "-e", `RESLOPE_BASE_PATH=${prefix}`,
      "-e", `RESLOPE_PACKAGE_WORKER=${worker}`, apiImage]);
    try {
      await awaitReady(async () => (await docker("inspect", "--format", "{{.State.Health.Status}}", api)) === "healthy", "API readiness");
    } catch (error) {
      throw new Error(await describe(api), { cause: error });
    }
  }
  async function startWeb() {
    await start(web, ["-e", `RESLOPE_BASE_PATH=${prefix}`, "-e", `RESLOPE_PUBLIC_URL=${base}`,
      "-e", `RESLOPE_API_BASE_URL=http://${api}:4301${prefix}`, webImage]);
    try {
      await awaitReady(async () => (await http("/")).ok, "web SSR through Caddy");
    } catch (error) {
      throw new Error(await describe(web), { cause: error });
    }
  }
  async function remove(container: any) {
    await docker("stop", "--time", "35", container);
    await docker("rm", "-v", container);
    containers.delete(container);
  }

  return { http, base, origin, data, web, newVolume, startApi, startWeb, remove };
}

async function expectStatus(response: any, status: any) {
  assert.equal(response.status, status, response.url + " " + (response.status === status ? "" : (await response.text()).slice(0, 500)));
  return response;
}

async function json(response: any, status = 200) {
  return (await expectStatus(response, status)).json();
}

async function assertLivePublication(http: any, slug: string, versionId: string) {
  const response = await expectStatus(await http(`/api/v1/artifacts/${slug}/events?version=${versionId}`), 200);
  assert.match(response.headers.get("content-type"), /^text\/event-stream/);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffered = "";
  async function event(name: string) {
    for (;;) {
      const end = buffered.indexOf("\n\n");
      if (end !== -1) {
        const record = buffered.slice(0, end);
        buffered = buffered.slice(end + 2);
        if (record.split("\n").includes("event: " + name)) {
          return JSON.parse(record.split("\n").find(line => line.startsWith("data: "))!.slice(6));
        }
      } else {
        const { value, done } = await reader.read();
        assert.ok(!done, "Stream closed before " + name);
        buffered += value;
      }
    }
  }
  try {
    assert.equal((await event("hello")).slug, slug);
    const updated = await json(await http("/api/v1/publications", { method: "POST", auth: true, key: randomUUID(),
      body: { slug, expected_version: versionId, html, visibility: "public" } }));
    assert.notEqual(updated.versionId, versionId);
    assert.deepEqual(await event("version"), { slug, versionId: updated.versionId, versionNumber: 2 });
    return updated.versionId;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function assertRuntime(image: any, files: any) {
  await docker("run", "--rm", "--entrypoint", "bun", image, "-e", `
    const assert = require("node:assert/strict");
    const fs = require("node:fs");
    for (const file of process.argv.slice(1)) assert(fs.statSync(file).size > 0, file);
    assert(!fs.existsSync(".next"));
    assert.throws(() => require.resolve("next"), { code: "MODULE_NOT_FOUND" });
  `, "LICENSE", "NOTICE", "RUNTIME-NOTICES.txt", "licenses/shadcn-ui.txt", ...files);
}

test("image dependency isolation and required runtime files", async () => {
  await Promise.all([
    assertRuntime(apiImage, ["dist-archive/reader", "apps/api/dist/server.mjs", "public/vendor/pdfjs/pdf.worker.min.mjs",
      "public/vendor/pdfjs/LICENSE", "src/content/llms.txt", "skills/reslope/SKILL.md"]),
    assertRuntime(webImage, ["apps/web/dist/client/.vite/manifest.json", "apps/web/dist/server/entry.server.js",
      "apps/web/dist/client/THIRD-PARTY.txt", "apps/web/dist/client/platform/icon.png"]),
  ]);
});

for (const prefix of ["", "/team/artifacts"]) {
  test(`packaged SSR, API, CLI and MCP through Caddy at ${prefix || "/"}`, { timeout: 180_000 }, async t => {
    const { http, base, origin, data, web, newVolume, startApi, startWeb, remove } = await startFixture(t, prefix);
    await startApi("fixture", await newVolume("data"));
    await startWeb();
    await assertAgentDocuments(base);
    await assertGatewayRoutes(base);
    assert.equal((await json(await http("/api/v1/instance"))).release, JSON.parse(await readFile("package.json", "utf8")).version);
    const document = await (await expectStatus(await http("/?scope=public"), 200)).text();
    assert.match(document, /<!doctype html>/i);
    const bundle = [...document.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)]
      .map(([, value]) => value).filter(value => value.startsWith(prefix + "/_web/assets/"));
    assert.ok(bundle.some(path => path.endsWith(".js")) && bundle.some(path => path.endsWith(".css")));
    for (const path of bundle) {
      const asset = await expectStatus(await http(path, { at: origin }), 200);
      assert.match(asset.headers.get("cache-control"), /immutable/);
    }
    await expectStatus(await http("/?scope=public", { headers: { accept: "application/vnd.reslope.shell+json" } }), 200);
    await expectStatus(await http("/icon.png"), 200);
    await expectStatus(await http("/brand/social.png", { headers: { range: "bytes=0-9" } }), 206);
    const worker = await expectStatus(await http("/vendor/pdfjs/pdf.worker.min.mjs", { method: "HEAD" }), 200);
    assert.equal(worker.headers.get("access-control-allow-origin"), "*");
    await expectStatus(await http("/_next/static/missing.js"), 404);
    for (const [path, property, value] of [
      ["/.well-known/oauth-authorization-server" + prefix, "issuer", base],
      ["/.well-known/openid-configuration" + prefix, "issuer", base],
      ["/.well-known/oauth-protected-resource" + prefix + "/mcp", "resource", base + "/mcp"],
      ["/.well-known/oauth-protected-resource" + prefix + "/api", "resource", base + "/api"],
    ]) {
      assert.equal((await json(await http(path, { at: origin })))[property], value);
    }
    const published = await json(await http("/api/v1/publications", { method: "POST", auth: true,
      key: randomUUID(), body: { html, title: "Packaged artifact", visibility: "public" } }));
    const { slug, versionId } = published;
    const fixed = await json(await http("/api/v1/artifacts/" + slug + "/shares", { method: "POST", auth: true,
      body: { policy: "public", mode: "view", versionId } }), 201);
    const browser = await openChromium(t);
    const page = await browser.newPage();
    assert.equal((await page.goto(base + "/s/" + slug))?.status(), 200);
    await assertPreviewFrame(page, { slug, versionId, publicUrl: base, heading: "Packaged artifact" });
    const phone = await browser.newPage();
    await phone.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    const reader = base + "/s/" + slug;
    await phone.goto(reader);
    await phone.waitForSelector(".reader-indicator", { visible: true });
    await phone.waitForFunction(() => {
      const frame = document.querySelector(".fs-frame")?.getBoundingClientRect();
      const dot = document.querySelector(".reader-indicator")?.getBoundingClientRect();
      return frame?.left === 0 && frame.top === 0 && frame.right === innerWidth && frame.bottom === innerHeight &&
        dot && dot.right <= innerWidth && dot.width >= 44 && dot.height >= 44 &&
        document.querySelector('meta[name="theme-color"]')?.content === "rgb(18, 52, 86)";
    });
    await phone.tap(".reader-indicator");
    await phone.waitForSelector("#reader-tools", { visible: true });
    await hideReader(phone);
    await phone.close();

    const mcp = await openMcp(t, base, token);
    const cli = await installCli(data, base, { token });
    assert.equal((await cli.run("read", "--file", "index.html", "--", slug)).text, html);
    assert.equal((await mcp("get_artifact", { slug })).version.id, versionId);

    const latest = await assertLivePublication(http, slug, versionId);
    await remove(web);
    await expectStatus(await http("/?scope=public"), 502);
    assert.equal((await cli.run("info", "--", slug)).currentVersionId, latest);
    assert.equal((await mcp("read", { file: "index.html", slug })).text, html);
    assert.equal((await json(await http("/api/v1/artifacts/" + slug, { auth: true }))).version.id, latest);
    await startWeb();
    await expectStatus(await http("/s/" + slug), 200);
    await expectStatus(await http("/s/" + slug + "?version=" + versionId), 403);
    assert.equal((await page.goto(base + "/v/" + fixed.token))?.status(), 200);
    await assertPreviewFrame(page, { slug, versionId, publicUrl: base, shareToken: fixed.token, heading: "Packaged artifact" });
  });
}
