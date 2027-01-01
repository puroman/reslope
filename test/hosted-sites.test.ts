import { publicPath, internalSites } from "../apps/api/src/http/internal-sites";
import { describe, expect, test } from "vitest";
import { classifyHost, hostname, hostGate, sameSite, siteConfig } from "@reslope/contracts/hosted-sites";

const env = {
  RESLOPE_SITES: "on", RESLOPE_DOMAIN: "app.example.org", RESLOPE_PUBLIC_URL: "https://app.example.org",
  RESLOPE_REDIRECT_HOSTS: "old.example.org", RESLOPE_PUBLIC_SHARE_DOMAIN: "shares.example.net",
  RESLOPE_SITES_PREVIEW_DOMAIN: "drafts.example.com",
};
describe("hosted Sites ingress", () => {
  test("requires a fixed, matching origin only when enabled", () => {
    expect(siteConfig({})).toBeNull();
    for (const url of ["", "https://other.example.org", "https://user@app.example.org", "http://app.example.org"]) {
      expect(() => siteConfig({ ...env, RESLOPE_PUBLIC_URL: url })).toThrow();
    }
  });
  test("classifies by authority before the path", () => {
    const config = siteConfig(env)!;
    for (const [host, kind] of Object.entries({
      "APP.example.org:443": "app", "old.example.org": "retired", "one.shares.example.net": "share",
      "p.drafts.example.com": "preview", "drafts.example.com": "reject", "a.b.drafts.example.com": "reject",
      "example.dev": "site", "app.example.org.": "reject", "app.example.org:99999": "reject",
      "app.example.org@evil.test": "reject", "app.example.org/": "reject", "": "reject",
    })) expect(classifyHost(config, host), host).toBe(kind);
    expect(hostname("Bücher.example")).toBe("xn--bcher-kva.example");
  });
});


test("only the app receives public API and asset requests", () => {
  const config = siteConfig(env)!;
  for (const path of ["/mcp", "/api/v1/instance", "/oauth", "/_web/main.js", "/s/news"]) {
    expect(hostGate(config, config.app, path, "GET")).toBeNull();
    expect(hostGate(config, "news.example.dev", path, "GET")?.status).toBe(404);
    expect(hostGate(config, "old.example.org", path, "GET")?.headers.get("location")).toBe(config.origin + path);
  }
  expect(sameSite("a.github.io", "b.github.io")).toBe(true);
  expect(siteConfig({ ...env, RESLOPE_SITES_PREVIEW_DOMAIN: "preview.example.net" })?.previewsEnabled).toBe(false);
});

test("only public site paths reach the approved version", () => {
  for (const path of ["/api/x", "/%6dcp", "/s/slug", "/v/key", "/internal/sites", "/../x", "/foo%2fbar", "/.git/config", "/a%00", "/CNAME"]) {
    expect(publicPath(path), path).toBeNull();
  }
  expect(publicPath("/app/previews/name/?page=1")).toBe("app/previews/name/index.html");
});

test("private listener authenticates reads and isolates TLS decisions", async () => {
  const handle = internalSites(siteConfig(env)!, "internal", "ask", {
    allowCertificate: async () => true,
    read: async () => new Response("public"),
  });
  const send = (path: string, token = "") => handle(new Request("http://api:4302/internal/sites/" + path,
    { headers: { "X-Reslope-Internal": token } }));
  const path = "public-read?host=example.dev&path=/";
  expect((await send(path)).status).toBe(403);
  expect(await (await send(path, "internal")).text()).toBe("public");
  for (const domain of ["app.example.org", "old.example.org", "one.drafts.example.com", "shares.example.net", "one.shares.example.net"]) {
    expect((await send("tls-ask?token=ask&domain=" + domain)).status).toBe(403);
  }
  expect((await send("tls-ask?token=ask&domain=example.dev")).status).toBe(200);
});
