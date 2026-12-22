import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_BASE, resolvePublicBase } from "@/lib/publish-skill";
import { agentDocumentRoutes } from "../apps/api/src/http/agent-document-routes";

afterEach(() => vi.unstubAllEnvs());

const routes = agentDocumentRoutes();
const manuals = [
  ["/AGENTS.md", "text/markdown", "# Working with artifacts"],
  ["/llms.txt", "text/plain", "# Artifact library"],
  ["/for-agents.md", "text/markdown", "---\nname:"],
];
const mounts = ["", "/reslope", "/tools/reslope"];

function requestAt(base: string, route: string, mount: string, headers: Record<string, string>) {
  const url = new URL(base + route);
  // The outer router strips the mount before dispatching to the document routes.
  url.pathname = url.pathname.substring(mount.length);
  return routes.fetch(new Request(url, { headers }));
}

function expectLocalLinks(body: string, base: string) {
  const destinations = Array.from(body.matchAll(/\]\((https?:\/\/[^)]+)\)/g), match => match[1]);
  expect(destinations.length).toBeGreaterThan(0);
  for (const url of destinations) expect(url.startsWith(base + "/")).toBe(true);
  expect(body).toContain(base + "/for-agents.md");
  expect(body).not.toMatch(/Signed-off-by|npm test|CONTRIBUTING/);
}

describe.each(manuals)("Anonymous GET %s", (route, mime, start) => {
  it.each(mounts)("uses canonical links with sign-in enabled at %j", async mount => {
    const base = "https://docs.example.net" + mount;
    vi.stubEnv("RESLOPE_BASE_PATH", mount);
    vi.stubEnv("RESLOPE_PUBLIC_URL", base);
    vi.stubEnv("RESLOPE_CREATE_POLICY", "login");
    vi.stubEnv("RESLOPE_OIDC_ISSUER", "https://login.example.net");
    const host = "internal:4300";
    const reply = await requestAt("http://" + host + mount, route, mount, {
      host, "x-forwarded-proto": "http", "accept-language": "zh-CN",
    });
    expect(reply.status).toBe(200);
    const headers = reply.headers;
    expect(headers.get("content-type")).toBe(mime + "; charset=utf-8");
    expect(headers.get("location")).toBeNull();
    expect(headers.get("set-cookie")).toBeNull();
    expect(headers.get("cache-control")).toBe("public, max-age=3600");
    expect(headers.get("vary")?.toLowerCase()).toBe("host, x-forwarded-proto");
    const body = await reply.text();
    expect(body.startsWith(start)).toBe(true);
    expect(body).toContain(base);
    for (const token of ["{{BASE_URL}}", "reslope.example.com", host]) expect(body).not.toContain(token);
    if (route !== "/for-agents.md") expectLocalLinks(body, base);
  });

  it.each(mounts)("recomputes the host and scheme per request at %j", async mount => {
    vi.stubEnv("RESLOPE_BASE_PATH", mount);
    vi.stubEnv("RESLOPE_PUBLIC_URL", "");
    let previous: string | undefined;
    for (const [host, scheme] of [["one.example.net", "https"], ["two.example.net", "http"]]) {
      const base = scheme + "://" + host + mount;
      const reply = await requestAt(base, route, mount, { host, "x-forwarded-proto": scheme });
      const body = await reply.text();
      expect(body).toContain(base);
      expect(body).not.toContain(DEFAULT_BASE);
      if (previous) expect(body).not.toContain(previous);
      previous = base;
    }
  });
});

describe.each(mounts)("Proxy resolution with mount %j", mount => {
  function proxy() {
    vi.stubEnv("RESLOPE_PUBLIC_URL", "");
    vi.stubEnv("RESLOPE_BASE_PATH", mount);
    return (fields: Record<string, string>) => resolvePublicBase(new Headers(fields));
  }

  it("recomputes the first forwarded scheme for the same host and port", () => {
    const address = proxy();
    const host = "docs.example.net:8443";
    expect(address({ host, "x-forwarded-proto": "https, http" })).toBe("https://" + host + mount);
    expect(address({ host, "x-forwarded-proto": "http, http" })).toBe("http://" + host + mount);
  });

  it("falls back consistently for blank, malformed and absent hosts", () => {
    const address = proxy();
    const fallback = DEFAULT_BASE + mount;
    for (const host of ["", "evil.example/path", "user@evil.example", 'evil"><script>']) {
      expect(address({ host }), host).toBe(fallback);
    }
    expect(address({})).toBe(fallback);
  });
});

it("checks every replacement of an invalid public URL", () => {
  const headers = new Headers({ host: "docs.example.net" });
  const invalid = ["https://user:secret@example.net", "javascript:alert(1)", "https://example.net/?q=secret", "https://example.net/#fragment"];
  for (const url of invalid) {
    vi.stubEnv("RESLOPE_PUBLIC_URL", url);
    expect(() => resolvePublicBase(headers), url).toThrow();
  }
});
