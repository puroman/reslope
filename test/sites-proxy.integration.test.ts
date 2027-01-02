// The generated configuration in a real Caddy: RESLOPE_DEPLOY_CONTAINERS=1 bun --bun vitest run test/sites-proxy.integration.test.ts
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const id = "sites-proxy-" + randomUUID().slice(0, 8), image = process.env.CADDY_IMAGE || "caddy:2";
const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const names = { upstream: id + "-upstream", caddy: id + "-caddy", gateway: id + "-gateway" };
// Plays the API, the web app and the certificate question. Each answer says what arrived.
const UPSTREAM = `{
	auto_https off
}
:4300, :4301 {
	header Set-Cookie "app=secret"
	respond "{http.request.local.port} {http.request.host} cookie={http.request.header.Cookie} auth={http.request.header.Authorization} fwd={http.request.header.X-Forwarded-Host}"
}
:4302 {
	@known query token=ask-secret domain=blog.site.test
	respond @known 200
	respond 403
}
`;
const SETTINGS = `RESLOPE_SITES=on
RESLOPE_WITH_CADDY=on
RESLOPE_DOMAIN=app.test
RESLOPE_REDIRECT_HOSTS=old.test, older.test
RESLOPE_PUBLIC_SHARE_DOMAIN=shares.test
RESLOPE_SITES_PREVIEW_DOMAIN=preview.test
RESLOPE_SITES_PREISSUE=first.site.test
RESLOPE_SITES_TLS=internal
`;

interface Answer { status: number; body: string; location?: string; cookies?: string[] }
let root: string, ports: { http: number; https: number; gateway: number };
const ask = (host: string, kind: keyof typeof ports = "https", target = "/page?x=1") => new Promise<Answer>((resolve, reject) => {
  const client = kind === "https" ? https : http;
  client.get({ host: "127.0.0.1", port: ports[kind], path: target, servername: host, rejectUnauthorized: false, agent: false, timeout: 8000,
    headers: { host, cookie: "a=1", authorization: "Bearer x", "x-forwarded-host": "evil.test" } }, response => {
    let body = "";
    response.setEncoding("utf8").on("data", part => body += part).on("end", () =>
      resolve({ status: response.statusCode!, body, location: response.headers.location, cookies: response.headers["set-cookie"] }));
  }).on("error", reject);
});

describe.skipIf(process.env.RESLOPE_DEPLOY_CONTAINERS !== "1")("the proxy in front of sites", () => {
  beforeAll(async () => {
    root = mkdtempSync(path.join(tmpdir(), "reslope-proxy-"));
    for (const part of ["scripts/deploy", "deploy"]) cpSync(part, path.join(root, part), { recursive: true });
    writeFileSync(path.join(root, ".env"), SETTINGS);
    writeFileSync(path.join(root, "upstream"), UPSTREAM);
    writeFileSync(path.join(root, "deploy/extra.caddy"), "other.test, http://other.test {\n\ttls internal\n\tredir https://blog.site.test{uri} 302\n}\n");
    execFileSync(path.join(root, "scripts/deploy/sites-config.sh"), { env: { PATH: process.env.PATH, NODE_ENV: "test" } });
    docker("network", "create", id);
    docker("run", "-d", "--name", names.upstream, "--network", id, "--network-alias", "api", "--network-alias", "web", "-v", `${root}/upstream:/etc/caddy/Caddyfile:ro`, image);
    const shared = ["--network", id, "-e", "API_UPSTREAM=api:4301", "-e", "WEB_UPSTREAM=web:4300", "-e", "RESLOPE_SITES_ASK_TOKEN=ask-secret",
      ...["routes", "sites", "previews"].flatMap(name => ["-v", `${root}/deploy/${name}.caddy:/etc/caddy/${name}.caddy:ro`])];
    docker("run", "-d", "--name", names.caddy, "-p", "127.0.0.1::80", "-p", "127.0.0.1::443", ...shared, "-v", `${root}/deploy/generated/Caddyfile:/etc/caddy/Caddyfile:ro`, image);
    docker("run", "-d", "--name", names.gateway, "-p", "127.0.0.1::4300", ...shared, "-v", `${root}/deploy/generated/Gatewayfile:/etc/caddy/Caddyfile:ro`, image);
    const port = (name: string, inside: number) => Number(docker("port", name, `${inside}/tcp`).split("\n")[0]!.split(":").pop());
    ports = { http: port(names.caddy, 80), https: port(names.caddy, 443), gateway: port(names.gateway, 4300) };
    await vi.waitFor(async () => {
      for (const kind of ["https", "gateway"] as const) expect((await ask("app.test", kind)).status).toBe(200);
    }, { timeout: 30_000, interval: 300 });
  }, 90_000);
  afterAll(() => {
    for (const name of Object.values(names)) try { docker("rm", "-f", name); } catch { /* It did not start. */ }
    try { docker("network", "rm", id); } catch { /* It was not made. */ }
    rmSync(root, { recursive: true, force: true });
  }, 60_000);

  it("keeps the credentials of the app on the app, and takes them from sites and shares", async () => {
    for (const kind of ["https", "gateway"] as const) {
      const app = await ask("app.test", kind);
      expect(app).toMatchObject({ cookies: ["app=secret"], body: expect.stringContaining("app.test cookie=a=1 auth=Bearer x") });
      expect((await ask("app.test", kind, "/api/me")).body).toMatch(/^4301 /);
      for (const host of ["blog.site.test", "first.site.test", "abc.shares.test"]) {
        for (const target of ["/", "/api/me"]) {
          const site = await ask(host, kind, target);
          expect(site).toMatchObject({ status: 200, body: `4300 ${host} cookie= auth= fwd=` });
          expect(site.cookies).toBeUndefined();
        }
      }
      const preview = await ask("abc.preview.test", kind);
      expect(preview).toMatchObject({ cookies: ["app=secret"], body: expect.stringContaining("4300 abc.preview.test cookie=a=1 auth= ") });
    }
  });

  it("moves retired hosts of the app, and plain HTTP", async () => {
    for (const host of ["old.test", "older.test"]) for (const kind of ["https", "gateway"] as const)
      expect(await ask(host, kind)).toMatchObject({ status: 308, location: "https://app.test/page?x=1" });
    for (const host of ["app.test", "blog.site.test", "abc.shares.test"])
      expect(await ask(host, "http")).toMatchObject({ status: 308, location: `https://${host}/page?x=1` });
  });

  it("redirects the domains that only this server has", async () => {
    for (const kind of ["https", "http"] as const) expect(await ask("other.test", kind)).toMatchObject({ status: 302, location: "https://blog.site.test/page?x=1" });
  });

  it("gets no certificate for a host that the API does not know, and logs no token", async () => {
    await expect(ask("stranger.test")).rejects.toThrow();
    expect(execFileSync("sh", ["-c", `docker logs ${names.caddy} 2>&1`], { encoding: "utf8" })).not.toContain("ask-secret");
  });
});
