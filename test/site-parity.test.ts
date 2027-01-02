// Every operation of Sites over HTTP, MCP and the command line: each is there, and each checks the same scopes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SITE_SCOPES, siteOperations, type SiteOperation } from "@reslope/contracts/site-operations";
import { rbacQuery } from "@/lib/db";
import { account, artifact, call, grant, manager, sitesOff, sitesOn } from "./fixtures/sites-api";
import { interfaces, type Ask } from "./fixtures/site-interfaces";

beforeEach(() => sitesOn({ RESLOPE_CLOUD: "on", RESLOPE_SITES_DEFAULT_DOMAIN: "sites.example.net", RESLOPE_PUBLISH_API_TOKEN: OPERATOR, RESLOPE_CREATE_POLICY: "open" }));
afterEach(() => sitesOff());

const OPERATOR = "operator-token-for-tests-0123456789";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
/** A value for each field that an operation cannot do without. */
const SAMPLES: Record<string, unknown> = {
  grantId: "agr_none", connectionId: "con_none", domain: "example.dev", hostname: "www.example.dev", workspace: "acme", report: "rep_none", plugin: "none", collection: "posts", record: "first",
  recordSlug: "first", share: "a".repeat(26), link: "shr_none", media: "med_1", comment: "cmt_none", preview: "prv_none", webhook: "whk_none", delivery: "dlv_none", import: "blog", idToken: "an.id.token.of.the.provider", name: "sample", scopes: ["sites:write"],
  reason: "A test", require_review: true, artifact: "none", slug: "sample", administrator: "nobody@work.example", address: "https://www.example.dev/", code: "export const plugin = {}", settings: {},
  title: "A site", path: "public/index.html", files: { "public/index.html": "<h1>Hi</h1>" }, version: "ver_none", audience: "anyone", data: { slug: "first" }, records: [{ collection: "posts", data: { slug: "first" } }],
  revision: "rvn_none", alt: "A dot", body: "Hello", url: "https://hooks.example.net/in", fields: { slug: "slug" },
};
const SPECIAL: Record<string, Record<string, unknown>> = {
  site_compare: { source: "https://localhost" }, content_import: { content: { format: "reslope-site-content", formatVersion: 1 } }, media_upload: { content: PNG, name: "dot.png" }, media_replace: { content: PNG }, site_icon_set: { content: PNG },
  review_decide: { decision: "approve", version: "ver_none" }, report_close: { decision: "dismissed" }, workspace_create: { slug: "fresh" },
};
function sample(operation: SiteOperation, slug: string) {
  const given: Record<string, unknown> = operation.path.includes("{slug}") ? { slug } : {};
  const fields = new Set([...[...operation.path.matchAll(/\{(\w+)\}/g)].map(match => match[1]), ...Object.entries(operation.input.shape).filter(([, schema]) => !(schema as { safeParse(value: unknown): { success: boolean } }).safeParse(undefined).success).map(([name]) => name)]);
  for (const field of fields) given[field] ??= SPECIAL[operation.name]?.[field] ?? SAMPLES[field];
  const input = { ...given, ...SPECIAL[operation.name] };
  expect(operation.input.safeParse(input).error?.issues, operation.name).toBeUndefined();
  return input;
}
const each = siteOperations as readonly SiteOperation[];
async function everywhere(token: string | null | (() => Promise<string>), name: string, input: Record<string, unknown>) {
  const found: Record<string, [number, string | null]> = {};
  for (const [via, ask] of Object.entries<Ask>(interfaces)) {
    // An MCP connection always has a credential, also where the operation needs none.
    const { status, code } = await ask(typeof token === "function" ? await token() : token ?? (via === "mcp" ? OPERATOR : null), name, input);
    found[via] = [status, code];
  }
  return found;
}
const same = (status: number, code: string) => ({ http: [status, code], mcp: [status, code], cli: [status, code] });

async function personalToken(owner: { cookie: string }) {
  const answer = await call(owner as never, "POST", "/api/v1/me/tokens", { name: "Ordinary" });
  expect(answer.status).toBe(201);
  return String(answer.json.token);
}

describe("each operation over HTTP, MCP and the command line", () => {
  it("refuses an agent token without its scope, and every other credential that may not use it", async () => {
    const owner = await account(), site = await artifact(owner), managing = await manager(owner), ordinary = await personalToken(owner);
    const { token } = await grant(managing, { artifacts: [site.slug], hostnames: ["www.example.dev"], allowCreate: true });
    const { grant: { id } } = await grant(managing, {});
    for (const operation of each) {
      const { name, scopes, person, managed } = operation, input = sample(operation, site.slug);
      if (person === "open") continue;
      // The same token each time, with everything except what this operation asks for.
      const others = SITE_SCOPES.filter(scope => !scopes.includes(scope) && !(scope === "sites:write" && scopes.includes("sites:preview")));
      await rbacQuery("UPDATE hosted_sites_grants SET scopes=$2 WHERE id<>$1", [id, JSON.stringify(others)]);
      expect(await everywhere(token, name, input), name).toEqual(same(403, "insufficient_scope"));
      if (person !== "manager" && !managed) expect(await everywhere(managing, name, input), name).toEqual(same(403, "management_credential_only"));
      const refusal = person === "manager" ? "management_credential_required" : person === "admin" && !scopes.length ? "forbidden" : "insufficient_scope";
      expect(await everywhere(ordinary, name, input), name).toEqual(same(403, refusal));
    }
  }, 240_000);

  it("is there for the credential that may use it", async () => {
    const closed = ["insufficient_scope", "management_credential_only", "management_credential_required", "role_required", "forbidden", "sites_disabled", "cloud_disabled", "unauthorized", "invalid_token"];
    for (const operation of each) {
      const { name, scopes, person, managed, option } = operation;
      // site-grants.test.ts has the exchange, which needs a token of the sign-in provider.
      if (name === "management_credential_create") continue;
      const owner = await account();
      vi.stubEnv("RESLOPE_ADMIN_EMAILS", owner.email);
      const site = await artifact(owner), managing = await manager(owner), input = sample(operation, site.slug);
      const token = person === "open" ? null : scopes.length
        ? (await grant(managing, { scopes: [scopes[0]], artifacts: [site.slug], hostnames: ["www.example.dev"], allowCreate: scopes[0] === "sites:write", ...(option && { adminOptions: { [option]: true } }) })).token
        : person === "manager" || managed ? () => manager(owner) : OPERATOR;
      const found = await everywhere(token, name, input);
      for (const [via, [status, code]] of Object.entries(found)) {
        expect(status, `${name} over ${via}: ${code}`).toBeLessThan(500);
        expect(closed, `${name} over ${via}`).not.toContain(code);
      }
      // What changes nothing answers the same three times. After a change the second answer may differ, but never because of how it was asked.
      if (operation.method === "GET" || person === "open" || found.http[0] !== 200) expect(new Set(Object.values(found).map(String)).size, name + JSON.stringify(found)).toBe(1);
      else expect(Object.values(found).map(([, code]) => code), name).not.toContain("invalid_input");
    }
  }, 240_000);
});
