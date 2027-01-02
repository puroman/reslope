import { internalSites } from "../apps/api/src/http/internal-sites";
import { publicPath } from "@reslope/sites";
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
    state: async () => ({ kind: "redirect", to: "www.example.dev" }),
    manifest: async (_host, version) => version === "v1" ? { rules: null, files: ["public/a.css"] } : null,
    media: async () => null,
    icon: async () => null,
    plugins: async () => [],
    workspace: async () => null,
    count: async () => {},
    records: async (_host, version) => version === "v1" ? { items: [], total: 0 } : null,
    file: async (_host, version, path, range) => version !== "v1" ? null : range === "bytes=90-" ? { bytes: null, total: 12 } : { bytes: new TextEncoder().encode(path), ...(range && { part: [0, 11] as [number, number], total: 12 }) },
  }, { open: async () => null, read: async () => null });
  const send = (path: string, token = "") => handle(new Request("http://api:4302/internal/sites/" + path,
    { headers: { "X-Reslope-Internal": token } }));
  expect((await send("state?host=example.dev")).status).toBe(403);
  expect(await (await send("state?host=example.dev", "internal")).json()).toEqual({ kind: "redirect", to: "www.example.dev" });
  expect((await send("state?host=app.example.org", "internal")).status).toBe(404);
  expect(await (await send("file?host=example.dev&version=v1&path=public/a.css", "internal")).text()).toBe("public/a.css");
  expect(await (await send("manifest?host=example.dev&version=v1", "internal")).json()).toEqual({ rules: null, files: ["public/a.css"] });
  const records = (version: string, query: object) => send(`records?host=example.dev&version=${version}&query=${encodeURIComponent(JSON.stringify(query))}`, "internal");
  expect(await (await records("v1", { collection: "posts", limit: 10, offset: 0 })).json()).toEqual({ items: [], total: 0 });
  for (const answer of [await records("v2", { collection: "posts", limit: 10, offset: 0 }), await records("v1", { collection: "posts", limit: 10, offset: 0, state: "draft" })]) expect(answer.status).toBe(404);
  const part = async (range: string) => { const answer = await handle(new Request("http://api:4302/internal/sites/file?host=example.dev&version=v1&path=public/a.css", { headers: { "X-Reslope-Internal": "internal", Range: range } })); return [answer.status, answer.headers.get("content-range")]; };
  expect([await part("bytes=0-"), await part("bytes=90-")]).toEqual([[206, "bytes 0-11/12"], [416, "bytes */12"]]);
  for (const path of ["manifest?host=example.dev&version=v2", "file?host=example.dev&version=v2&path=public/a.css", "file?host=example.dev&version=v1&path=../a", "other?host=example.dev"]) expect((await send(path, "internal")).status, path).toBe(404);
  for (const domain of ["app.example.org", "old.example.org", "one.drafts.example.com", "shares.example.net", "one.shares.example.net"]) {
    expect((await send("tls-ask?token=ask&domain=" + domain)).status).toBe(403);
  }
  expect((await send("tls-ask?token=ask&domain=example.dev")).status).toBe(200);
});
