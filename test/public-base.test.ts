import { readdirSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import reserved from "../config/reserved-base-paths.json";
import { appFetch, appPath } from "@/lib/app-path";
import { validateBasePath } from "@/lib/base-path";
import { baseFromHeaders, parsePublicUrl, requestBase } from "@/lib/public-base";
import { describeRuntime } from "@/lib/runtime";
import { isSameOrigin } from "@/lib/session";

const previous = "https://old.example";
const canonical = "https://new.example/reslope";

function deploy(url: string, mount: string) {
  vi.stubEnv("RESLOPE_PUBLIC_URL", url);
  vi.stubEnv("RESLOPE_BASE_PATH", mount);
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("mounted application", () => {
  beforeEach(() => deploy(canonical, "/reslope"));

  it("uses its configured URL for both current and previous login links and proxy headers", () => {
    for (const base of [canonical, previous]) {
      expect(requestBase(new Request(`${base}/api/auth/login`))).toBe(canonical);
    }
    expect(baseFromHeaders(new Headers({ host: "evil.example", "x-forwarded-proto": "http" }))).toBe(canonical);
  });

  it.each([
    ["https://new.example", true],
    [previous, false],
    ["null", false],
    [canonical, false],
  ] as const)("checks Origin %s against the canonical origin", (origin, allowed) => {
    const request = new Request(`${canonical}/api/v1/artifacts`, { headers: { origin } });
    expect(isSameOrigin(request)).toBe(allowed);
  });

  it.each([
    ["/api/v1/artifacts?q=1", "/reslope/api/v1/artifacts?q=1"],
    ["/reslope/api/v1/artifacts", "/reslope/api/v1/artifacts"],
    ["/", "/reslope/"],
    ["https://cdn.example/a.png", "https://cdn.example/a.png"],
    ["//cdn.example/a.png", "//cdn.example/a.png"],
    ["#section", "#section"],
  ])("maps %s to %s", (input, expected) => {
    expect(appPath(input)).toBe(expected);
  });

  it("prefixes only the local request and passes through the POST body", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("ok"));
    vi.stubGlobal("fetch", fetch);
    const init = { method: "POST", body: "payload" };
    await appFetch("/api/v1/artifacts", init);
    await appFetch("https://other.example/api", init);
    expect(fetch.mock.calls).toEqual([
      ["/reslope/api/v1/artifacts", { method: "POST", body: "payload" }],
      ["https://other.example/api", { method: "POST", body: "payload" }],
    ]);
  });
});

it("derives the public root from the request or proxy when unconfigured", () => {
  deploy("", "");
  expect(requestBase(new Request(`${previous}/api/v1/artifacts`))).toBe(previous);
  const headers = new Headers({ host: "proxy.example", "x-forwarded-proto": "https" });
  expect(baseFromHeaders(headers)).toBe("https://proxy.example");
});

it.each([
  [canonical, "/reslope"],
  ["", ""],
  [previous, ""],
])("accepts public URL %j at mount %j", (url, mount) => {
  deploy(url, mount);
  expect(describeRuntime().errors).toEqual([]);
});

it.each([
  [previous, /must match.*build-time/],
  ["", /Subpath deployments require/],
] as const)("refuses public URL %j at /reslope", (url, reason) => {
  deploy(url, "/reslope");
  expect(describeRuntime().errors.join(" ")).toMatch(reason);
});

it.each([
  "https://user:pass@new.example/reslope", "https://new.example/reslope?x=1",
  "https://new.example/a/../reslope", "https://new.example/%61rtifact-site",
])("rejects a noncanonical address %s", url => {
  expect(() => parsePublicUrl(url)).toThrow();
});

const routes = ["api", "s", "oauth", "me", "v", "brand", "vendor", "_web"];
it.each(routes.flatMap(name => [`/${name}`, `/${name}/nested`]))("refuses mount %s at startup", mount => {
  deploy(`https://new.example${mount}`, mount);
  expect(describeRuntime().errors.join(" ")).toMatch(/reserved application route/);
});

const directories = readdirSync("public", { withFileTypes: true })
  .filter(entry => entry.isDirectory() && /^[a-zA-Z0-9_-]+$/.test(entry.name));
it.each(directories)("reserves public directory /$name", ({ name }) => {
  expect(reserved).toContain(name);
  expect(() => validateBasePath(`/${name}`)).toThrow(/reserved/);
});

it.each(["", "/reslope", "/tools/reslope", "/api-tools"])("allows distinct prefix %j", mount => {
  expect(() => validateBasePath(mount)).not.toThrow();
});
