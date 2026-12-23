import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SITE_NAME } from "@reslope/contracts/brand-card";
import { json } from "@/lib/api-http";
import { skillResponse } from "@/lib/application/agent-instructions";
import {
  DEFAULT_BASE, getSkillForBase, getSkillMarkdown, getSkillVersion, parseSkill,
  resolvePublicBase, SKILL_VERSION_HEADER, skillSources, skillVersionOf,
} from "@/lib/publish-skill";

afterEach(() => vi.unstubAllEnvs());

const canonical = "https://library.example.test";
const name = "publish-to-reslope";
const opening = "---\nname: " + name;
const source = readFileSync("src/content/publish-skill.md", "utf8");

describe("Installing the publishing instructions", () => {
  it("starts with the committed markdown and reserves the version field for delivery", () => {
    expect(getSkillMarkdown()).toBe(source);
    expect(source).toContain("name: " + name);
    expect(source).toContain(DEFAULT_BASE);
    expect(source).not.toContain("skill_version:");
  });

  it("retains the installed version and metadata when the manual moves to another base", () => {
    const version = getSkillVersion();
    for (const base of [DEFAULT_BASE, canonical]) {
      const { meta, body } = parseSkill(base);
      expect(meta.name).toBe(name);
      expect(meta.description).toBeTruthy();
      expect(meta.description).toContain("this instance");
      expect(body.startsWith("# Publishing artifacts")).toBe(true);
      expect(body).not.toContain("---\nname:");
      expect(body).toContain(base);
      if (base !== DEFAULT_BASE) expect(body).not.toContain(DEFAULT_BASE);
      expect(getSkillForBase(base).startsWith(opening + "\nskill_version: " + version + "\n")).toBe(true);
    }
  });

  it("keeps every other byte when rendering at the example origin", () => {
    const markdown = getSkillForBase(DEFAULT_BASE);
    expect(markdown.replace(/^skill_version: [0-9a-f]{12}\n/m, "")).toBe(source.replaceAll("{{INSTANCE_NAME}}", SITE_NAME));
  });

  it.each([canonical, "https://a$&b.example"])("inserts %s literally at every reference", base => {
    const result = getSkillForBase(base);
    expect(result.startsWith(opening)).toBe(true);
    expect(result).toContain(base);
    expect(result).not.toContain(DEFAULT_BASE);
    expect(result.split(base)).toEqual(getSkillForBase(DEFAULT_BASE).split(DEFAULT_BASE));
    expect(result.split(base)).toHaveLength(source.split(DEFAULT_BASE).length);
  });
});

describe("Choosing the address for a manual", () => {
  it("drops a configured trailing slash even without a Host header", () => {
    vi.stubEnv("RESLOPE_PUBLIC_URL", canonical + "/");
    const request = new Request("https://ignored.example.test/manual");
    expect(resolvePublicBase(request.headers)).toBe(canonical);
  });

  it("keeps the current port when a host is requested twice", () => {
    const bare = new Headers({ host: "library.example.test" });
    const port = new Headers({ host: "library.example.test:8443" });
    expect(resolvePublicBase(bare)).toBe(canonical);
    expect(resolvePublicBase(port)).toBe(canonical + ":8443");
  });

  it("uses a forwarded HTTPS scheme", () => {
    const headers = new Headers({ host: "proxy.example.test", "x-forwarded-proto": "https" });
    expect(resolvePublicBase(headers)).toBe("https://proxy.example.test");
  });

  it("uses the example address with no headers", () => {
    expect(resolvePublicBase(new Headers())).toBe(DEFAULT_BASE);
  });

  it.each(['evil"><img src=x onerror=alert(1)>', "evil.example/path", "evil.example evil2.example",
    "user@evil.example", "evil.example:notaport"])("discards malformed Host %j", host => {
    expect(resolvePublicBase(new Headers({ host }))).toBe(DEFAULT_BASE);
  });
});

describe("Delivering /for-agents.md", () => {
  it("uses the configured origin on a request with no headers", async () => {
    vi.stubEnv("RESLOPE_PUBLIC_URL", canonical);
    const response = await skillResponse(new Request(canonical + "/for-agents.md"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(response.headers.get("vary")).toBe("Host, X-Forwarded-Proto");
    const body = await response.text();
    expect(body.startsWith(opening)).toBe(true);
    expect(body).toContain(canonical);
    expect(body).not.toContain(DEFAULT_BASE);
  });

  it("honors the request Host when the public URL is unset", async () => {
    const headers = { host: "library.example.test", "x-forwarded-proto": "https" };
    const response = await skillResponse(new Request("https://x/for-agents.md", { headers }));
    const body = await response.text();
    expect(body).toContain(canonical);
    expect(body).not.toContain(DEFAULT_BASE);
  });

  it("uses the example base when neither configuration nor Host is present", async () => {
    const response = await skillResponse(new Request("https://x/for-agents.md"));
    expect(await response.text()).toContain(DEFAULT_BASE);
  });
});

describe("Detecting a stale installation", () => {
  it("derives twelve hex digits from all four sources in order", () => {
    const files = ["skills/reslope/SKILL.md", "src/content/agent-guide.md", "src/content/agent-instructions.md"];
    const snapshot = [source, ...files.map(file => readFileSync(file, "utf8"))].join("\n\0\n");
    expect(skillSources()).toBe(snapshot);
    const version = getSkillVersion();
    expect(version).toMatch(/^[0-9a-f]{12}$/);
    expect(skillVersionOf(snapshot)).toBe(version);
    expect(skillVersionOf(source + "\n")).not.toBe(version);
    expect(skillVersionOf(snapshot + "\n")).not.toBe(version);
  });

  it("documents one version across the manual, JSON success and subsequent refusal", async () => {
    const request = new Request("https://x/for-agents.md", { headers: { host: "x" } });
    const version = getSkillVersion();
    const manual = await skillResponse(request);
    const success = json({ ok: true });
    const refusal = json({ error: "no" }, 404);
    expect(refusal.status).toBe(404);
    for (const response of [manual, success, refusal]) {
      expect(response.headers.get(SKILL_VERSION_HEADER)).toBe(version);
    }
    expect(SKILL_VERSION_HEADER).toBe("x-reslope-skill-version");
    expect(source).toContain(SKILL_VERSION_HEADER);
    expect(source).toContain("`skill_version`");
  });
});
