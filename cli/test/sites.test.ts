import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, vi } from "vitest";
import { run } from "../src/cli.js";
import { flagOf, siteOperations } from "../src/sites.js";
import type { FakeServer } from "./fake-server.js";
import { it } from "./workspace.js";

async function reslope(server: FakeServer, ...args: string[]) {
  vi.stubEnv("RESLOPE_URL", server.url);
  vi.stubEnv("RESLOPE_TOKEN", server.token("ann@example.com"));
  const out: string[] = [], err: string[] = [];
  const code = await run(args, { out: line => out.push(line), err: line => err.push(line), stdin: async () => "an.id.token\n" });
  return { code, out: out.join("\n"), err: err.join("\n"), sent: server.state.siteCalls.at(-1) };
}

describe("the commands for sites", () => {
  it("send what the server expects, each with its method and its address", async ({ server }) => {
    expect((await reslope(server, "sites", "host", "one", "blog.example.com", "--no-staging")).sent).toMatchObject({ name: "host_update", path: "/api/v1/artifacts/one/hosts/blog.example.com", input: { staging: false }, interface: "cli" });
    expect((await reslope(server, "sites", "host", "one", "blog.example.com", "--canonical")).sent!.input).toEqual({ canonical: true });
    expect((await reslope(server, "sites", "enable", "one", "blog.example.com", "--version-id", "ver_2")).sent).toMatchObject({ name: "host_enable", input: { version: "ver_2" } });
    expect((await reslope(server, "sites", "bind", "one", "--hostname", "blog.example.com")).sent).toMatchObject({ name: "host_bind", input: { hostname: "blog.example.com" } });
    expect((await reslope(server, "admin", "sites-policy", "set", "--no-require-review-by-default")).sent!.input).toEqual({ requireReviewByDefault: false });
    expect((await reslope(server, "admin", "domains", "remove", "*.example.com")).sent!.path).toBe("/api/v1/admin/domains/*.example.com");
  });

  it("read lists, limits and times as a person types them", async ({ server }) => {
    const { code, sent } = await reslope(server, "grants", "create", "--name", "Blog", "--scopes", "sites:write, sites:publish", "--hostnames", "a.example.com,b.example.com", "--limits", "bindingsPerDay=3", "--expires", "12h", "--json");
    expect(code).toBe(0);
    expect(sent!.input).toEqual({ name: "Blog", scopes: ["sites:write", "sites:publish"], hostnames: ["a.example.com", "b.example.com"], limits: { bindingsPerDay: 3 }, expiresInDays: 0.5 });
    expect((await reslope(server, "grants", "create", "--name", "Blog", "--scopes", "sites:write", "--limits", "wrong=3")).code).toBe(2);
    expect((await reslope(server, "sites", "policy", "set", "one")).code).toBe(2);
    expect((await reslope(server, "sites", "policy", "set", "one", "--no-require-review")).sent!.input).toEqual({ require_review: false });
  });

  it("write a secret to a new private file and never show it", async ({ server, dir }) => {
    const file = join(dir, "credential");
    const { code, out, sent } = await reslope(server, "grants", "create", "--name", "Blog", "--scopes", "sites:write", "--out", file);
    expect(code).toBe(0);
    expect(out).not.toContain("a-secret");
    expect(readFileSync(file, "utf8")).toBe("a-secret\n");
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(sent!.input).not.toHaveProperty("out");
    const calls = server.state.siteCalls.length;
    expect((await reslope(server, "grants", "create", "--name", "Blog", "--scopes", "sites:write", "--out", file)).code).not.toBe(0);
    expect(server.state.siteCalls).toHaveLength(calls);
  });

  it("send a folder or one file, and print a file as it is", async ({ server, dir }) => {
    for (const [name, text] of [["public/index.html", "<h1>é</h1>"], [".git/config", "secret"]]) {
      mkdirSync(join(dir, name, ".."), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    const page = { "public/index.html": { base64: Buffer.from("<h1>é</h1>").toString("base64") } };
    expect((await reslope(server, "sites", "create", dir, "--title", "Blog")).sent).toMatchObject({ name: "site_create", input: { title: "Blog", files: page } });
    expect((await reslope(server, "sites", "create", "--title", "Blog", "--starter", "blog")).sent!.input).toEqual({ title: "Blog", starter: "blog" });
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    expect((await reslope(server, "sites", "files", "update", "one", join(dir, "public/index.html"), "--delete", "a.txt,b.txt")).sent!.input).toEqual({ set: page, delete: ["a.txt", "b.txt"] });
    expect((await reslope(server, "sites", "upload", "one", join(dir, "none"))).code).toBe(2);
    expect((await reslope(server, "sites", "files", "get", "one", "--path", "public/index.html")).out).toBe("first\nsecond");
  });

  it("send a picture with its name, and a JSON file as what it says", async ({ server, dir }) => {
    const picture = join(dir, "Office.png"), content = join(dir, "content.json"), broken = join(dir, "broken.json");
    writeFileSync(picture, "picture"); writeFileSync(content, '{"records":[]}'); writeFileSync(broken, "{");
    expect((await reslope(server, "sites", "media", "upload", "one", picture, "--alt", "Our office")).sent).toMatchObject({ name: "media_upload", input: { name: "Office.png", alt: "Our office", content: Buffer.from("picture").toString("base64") } });
    expect((await reslope(server, "sites", "media", "upload", "one", picture, "--name", "a.png")).sent!.input).toMatchObject({ name: "a.png" });
    expect((await reslope(server, "sites", "content", "import", "one", content, "--publish")).sent).toMatchObject({ name: "content_import", input: { content: { records: [] }, publish: true } });
    expect((await reslope(server, "sites", "content", "import", "one", broken)).code).toBe(2);
  });

  it("send the identity token from standard input or a file, without the token of the connection", async ({ server, dir }) => {
    const file = join(dir, "token");
    writeFileSync(file, "from.a.file\n");
    expect((await reslope(server, "grants", "credential", "create", "-")).sent).toMatchObject({ input: { idToken: "an.id.token" }, auth: null });
    expect((await reslope(server, "grants", "credential", "create", file)).sent!.input).toEqual({ idToken: "from.a.file" });
  });

  it("give every field of every operation an option of its own", () => {
    for (const { properties } of siteOperations) {
      const flags = Object.keys(properties).map(flagOf);
      expect(new Set(flags).size).toBe(flags.length);
      for (const flag of flags) expect(["--version", "--json", "--help", "--base", "--out"]).not.toContain(flag);
    }
  });
});
