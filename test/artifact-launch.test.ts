import { expect, it, vi } from "vitest";
import { launchUrl, lookupPath, parseLaunchUrl, readLaunchLookup, ticketPath } from "@reslope/contracts/launch";
import { rbacQuery } from "@/lib/db";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import { publicationPolicy } from "@/lib/publication-policy";
import { createSite, replaceSiteContent } from "@/lib/sites";
import { routes } from "../apps/api/src/http/listener";
import { run } from "../cli/src/cli";
import { ReslopeClient } from "../cli/src/client";
import { personalToken, request, signIn, workspace, type Credentials } from "./fixtures/administration";
import { testAudit } from "./helpers";

workspace();
const app = routes("", new AbortController().signal);
const get = (path: string, headers: Credentials = {}) => app.request(request(path, headers));
const address = { server: "https://team.example/lab/a", id: "site_a-b", account: "c".repeat(64) };

it("keeps distinct identities across sites, mounts and readers, including icon choices", () => {
  const a = launchUrl(address);
  expect(a).toBe(address.server + "/launch/site_a-b/" + address.account);
  for (const query of ["", "?icon=blue", "?icon=green", "?icon=reslope"]) expect(parseLaunchUrl(a + query)).toEqual(address);
  for (const change of [{ server: "https://team.example" }, { server: "https://two.example/lab/a" },
    { account: "0".repeat(64) }, { id: "site_2" }]) {
    const other = { ...address, ...change };
    expect(launchUrl(other)).not.toBe(a);
    expect(parseLaunchUrl(launchUrl(other))).toEqual(other);
  }
  expect(lookupPath(address)).toBe("/api/v1/launch/site_a-b/" + address.account);
});

it("refuses ambiguous URLs, userinfo, loose identifiers and extra query fields", () => {
  const a = launchUrl(address);
  for (const server of ["javascript:alert(1)", "https://example.org/?key=a", "https://x:y@team.example", "https://x/a/..",
    "https://x//mount", "https://x/%2e", "https://x/%2f", "https://x/%252f", "https://x/\\", "https://x/%00", "https://x/%zz"]) {
    expect(() => launchUrl({ ...address, server })).toThrow();
  }
  for (const extra of ["?", "#", " ", "/", "?v=old", "?share=key", "?icon=green&t=a", "?icon=bad", "x".repeat(4096)]) {
    expect(parseLaunchUrl(a + extra)).toBeNull();
  }
  for (const bad of ["", "x".repeat(101), "x/../y", "x%20y", "x?share=k", "x#y"]) {
    expect(() => ticketPath(bad)).toThrow();
    expect(() => lookupPath({ ...address, id: bad })).toThrow();
  }
  const data = { id: address.id, account: address.account, versionId: "v1", slug: "report" };
  expect(readLaunchLookup({ ...data, unrelated: true }, address)).toEqual(data);
  for (const bad of [null, "", [data], { ...data, versionId: "bad?" }, { ...data, account: "a".repeat(64) },
    { ...data, id: "other" }, { ...data, slug: "../site" }]) expect(readLaunchLookup(bad, address)).toBeNull();
});

async function sample() {
  vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "private");
  const owner = await signIn();
  const { site, version } = await createSite({ mode: "paste", html: "<h1>Wednesday</h1>" }, { ownerId: owner.id });
  await flushAfterResponseForTests();
  const ticket = ticketPath(site.slug);
  const response = await get(ticket, owner.headers);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.status).toBe(200);
  const binding = readLaunchLookup(await response.json())!;
  expect(binding).toEqual({ id: site.id, slug: site.slug, account: expect.stringMatching(/^[a-f0-9]{64}$/), versionId: version.id });
  return { site, owner, ticket, binding, lookup: lookupPath(binding) };
}

it("uses the current readable version when a title and URL change, leaving old revision links alone", async () => {
  const { site, owner, binding, lookup } = await sample();
  const changed = await replaceSiteContent(site.slug, { mode: "paste", html: "<h1>Thursday</h1>" }, testAudit());
  await flushAfterResponseForTests();
  if (!changed || !("version" in changed)) throw new Error("Expected a revision");
  const slug = "moved-" + site.slug;
  await rbacQuery("UPDATE sites SET title=$1, slug=$2 WHERE id=$3", ["Thursday", slug, site.id]);
  const opened = await get(lookup, owner.headers);
  expect(opened.headers.get("cache-control")).toContain("no-store");
  expect(await opened.json()).toMatchObject({ ...binding, slug, versionId: changed.version.id });
  expect((await get("/api/v1/artifacts/" + slug + "?version_id=" + binding.versionId, owner.headers)).status).toBe(200);
  expect((await get(lookup + "?version_id=" + binding.versionId, owner.headers)).status).toBe(404);
  expect((await get(lookup, await personalToken(owner.id))).status).toBe(200);
  const policy = vi.spyOn(publicationPolicy, "allowsRequestVersion").mockResolvedValue(false);
  expect((await get(lookup, owner.headers)).status).toBe(404);
  expect(policy).toHaveBeenCalled();
  policy.mockRestore();
});

it("requires the original account even when the next user takes ownership", async () => {
  const { site, owner, ticket, lookup, binding } = await sample();
  const other = await signIn();
  for (const path of [ticket, lookup]) {
    expect((await get(path)).status).toBe(401);
    expect((await get(path, other.headers)).status).toBe(404);
    expect((await get(path + "?share=something", owner.headers)).status).toBe(404);
    expect((await get(path, { ...owner.headers, "x-artifact-share": "something" })).status).toBe(404);
  }
  await rbacQuery("UPDATE sites SET owner_id=$1 WHERE id=$2", [other.id, site.id]);
  const reissued = readLaunchLookup(await (await get(ticket, other.headers)).json())!;
  expect(reissued.id).toBe(site.id);
  expect(reissued.account).not.toBe(binding.account);
  expect((await get(lookupPath(reissued), other.headers)).status).toBe(200);
  for (const headers of [other.headers, owner.headers]) {
    const refused = await get(lookup, headers);
    expect(refused.status).toBe(404);
    expect(refused.headers.get("cache-control")).toContain("no-store");
    expect(await refused.json()).toMatchObject({ error: "Shortcut unavailable" });
  }
  await rbacQuery("UPDATE sites SET deleted_at=$1 WHERE id=$2", [Date.now(), site.id]);
  expect((await get(lookupPath(reissued), other.headers)).status).toBe(404);
});

it("prepares and resolves a shortcut from the command line with a token", async () => {
  const { site, owner, binding } = await sample(), base = "https://library.example.test";
  const other = await signIn();
  async function cli(userId: string, args: string[], send: (request: Request) => Response | Promise<Response> = request => app.request(request)) {
    const { authorization } = await personalToken(userId) as { authorization: string };
    vi.stubEnv("RESLOPE_URL", base);
    vi.stubEnv("RESLOPE_TOKEN", authorization.slice("Bearer ".length));
    const out: string[] = [], err: string[] = [];
    const code = await run(args, { out: line => out.push(line), err: line => err.push(line), stdin: async () => "" },
      (baseUrl, token) => new ReslopeClient({ baseUrl, token, retries: 0, fetch: (async (url: string, init: RequestInit) => send(new Request(url, init))) as typeof fetch }));
    return { code, out: out.join("\n"), err: err.join("\n") };
  }
  const resolve = ["shortcuts", "resolve", binding.id, binding.account];
  const prepared = await cli(owner.id, ["shortcuts", "prepare", site.slug, "--json"]);
  expect(prepared.code, prepared.err).toBe(0);
  expect(JSON.parse(prepared.out)).toEqual(binding);
  expect(JSON.parse((await cli(owner.id, [...resolve, "--json"])).out)).toMatchObject({ ...binding, kind: site.kind });
  const shown = await cli(owner.id, ["shortcuts", "prepare", site.slug]);
  expect(shown.out).toBe(launchUrl({ server: base, ...binding }));
  expect(shown.err).toContain(resolve.join(" "));
  expect((await cli(owner.id, resolve)).out).toContain("\t" + base + "/s/" + site.slug + "\t" + binding.versionId);

  for (const args of [["shortcuts", "prepare", site.slug], resolve]) {
    expect(await cli(other.id, args)).toMatchObject({ code: 1, out: "", err: expect.stringContaining("Shortcut unavailable") });
    expect(await cli(owner.id, args, () => Response.json({ features: [] }))).toMatchObject({ code: 1, out: "", err: expect.stringContaining("too old") });
  }
});
