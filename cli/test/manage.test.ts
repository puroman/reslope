import { expect, vi } from "vitest";
import { signedIn } from "../src/accounts.js";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { it } from "./workspace.js";
import type { FakeServer } from "./fake-server.js";

async function cli(...args: string[]) {
  const out: string[] = [], err: string[] = [];
  const code = await run(args, { out: line => out.push(line), err: line => err.push(line), stdin: async () => "" },
    (baseUrl, token) => new ReslopeClient({ baseUrl, token, sleep: async () => {} }));
  return { code, out: out.join("\n"), err: err.join("\n"), value: args.includes("--json") && out.length ? JSON.parse(out.join("\n")) : undefined };
}
/** An artifact that follows the sharing of its folder, and the connection of the person who published it. */
async function published(server: FakeServer) {
  const token = server.token();
  const { slug } = await new ReslopeClient({ baseUrl: server.url, token }).createPaste("<html><body>Tide</body></html>");
  const name = await signedIn(server.url, token, { email: "ann@example.com" }), page = server.state.sites.get(slug)!;
  page.followsSharing = true;
  return { slug, name, page };
}
const writes = (server: FakeServer) => server.state.requests.filter(request => request.path.endsWith("/comment-settings") && request.method !== "GET");
const visitor = (server: FakeServer) => signedIn(server.url, server.token("bo@example.com"), { email: "bo@example.com" });

it("shows who may comment", async ({ server }) => {
  const { slug, page } = await published(server);
  expect(await cli("comments", "policy", slug, "--json")).toMatchObject({ code: 0, value: { slug, mainPolicy: "login", readerAccess: true } });
  for (const [policy, text] of [["login", /signed in/], ["members", /access includes commenting/], ["off", /off/]] as const) {
    page.mainPolicy = policy;
    const { code, out } = await cli("comments", "policy", slug);
    expect({ code, out }).toEqual({ code: 0, out: expect.stringMatching(text) });
  }
  expect((await cli("comments", "policy", slug)).out).toContain("stay readable");
  // Artifacts from before readers could see the discussion.
  page.readerAccess = false;
  expect((await cli("comments", "policy", slug)).out).toMatch(/off for readers.*editors and the people who run it still read and write/);
  expect(writes(server)).toEqual([]);
  expect(page.followsSharing).toBe(true);
});

it("sets who may comment, and says that the artifact no longer follows shared settings", async ({ server }) => {
  const { slug, page } = await published(server);
  const { code, value } = await cli("comments", "policy", slug, "members", "--json");
  expect({ code, value }).toEqual({ code: 0, value: { slug, mainPolicy: "members", readerAccess: true, changed: true, before: "login", followsSharing: false } });
  expect(page).toMatchObject({ mainPolicy: "members", followsSharing: false });
  expect((await cli("comments", "policy", slug, "off")).out).toMatch(/Comments are off[^]*no longer follows[^]*guest account: then its main link is closed/);
  expect(writes(server)).toHaveLength(2);
});

it("sends nothing when the policy is already set", async ({ server }) => {
  const { slug, page } = await published(server);
  const { code, value } = await cli("comments", "policy", slug, "login", "--json");
  expect({ code, value }).toEqual({ code: 0, value: { slug, mainPolicy: "login", readerAccess: true, changed: false } });
  const plain = await cli("comments", "policy", slug, "login");
  expect(plain.out).toContain("Nothing changed");
  expect(plain.out).not.toContain("follow");
  expect(writes(server)).toEqual([]);
  expect(page.followsSharing).toBe(true);
});

it("previews a policy without sending it", async ({ server }) => {
  const { slug, page } = await published(server);
  const { code, value } = await cli("comments", "policy", slug, "off", "--dry-run", "--json");
  expect({ code, value }).toEqual({ code: 0, value: { slug, mainPolicy: "off", readerAccess: true, changed: true, before: "login", followsSharing: false, dryRun: true } });
  expect((await cli("comments", "policy", slug, "off", "--dry-run")).out).toMatch(/^Nothing was sent[^]*no longer follow[^]*guest account: then its main link would close/);
  expect((await cli("comments", "policy", slug, "login", "--dry-run", "--json")).value).toMatchObject({ changed: false, dryRun: true });
  expect(writes(server)).toEqual([]);
  expect(page.followsSharing).toBe(true);
});

it("refuses a policy it does not know, and a preview of nothing", async ({ server }) => {
  const { slug } = await published(server);
  for (const args of [[slug, "on"], [slug, "--dry-run"]]) expect((await cli("comments", "policy", ...args)).code, args.join(" ")).toBe(2);
  expect(writes(server)).toEqual([]);
});

it("passes on the refusal for somebody who does not manage the artifact", async ({ server }) => {
  const { slug, page } = await published(server);
  await visitor(server);
  for (const args of [[], ["off"], ["off", "--dry-run"]])
    expect(await cli("comments", "policy", slug, ...args)).toMatchObject({ code: 1, out: "", err: "error 404: Settings not found" });
  expect(await cli("views", slug)).toMatchObject({ code: 1, out: "", err: "error 403: forbidden" });
  expect(page.mainPolicy).toBeUndefined();
});

const open = (viewedAt: number, fields = {}) => ({ siteId: "site", shareId: null, viewedAt, userId: null, anonId: null, userAgent: "Test browser", ip: "192.0.2.7", displayName: null, email: null, ...fields });

it("shows the count of the last week, then who opened the artifact and when", async ({ server }) => {
  const { slug, page } = await published(server);
  expect((await cli("views", slug)).out).toMatch(/^Last 7 days: 0 opens, 0 visitors[^]*No opens on record/);
  page.opens = [
    open(Date.UTC(2026, 11, 24, 9), { userId: "u1", displayName: "Bo\u001b[31m\nLee", email: "bo@example.com" }),
    open(Date.UTC(2026, 11, 23, 9), { userId: "u2", email: "cy@example.com", shareId: "share_1" }), open(Date.UTC(2026, 11, 22, 9)),
  ];
  const { code, out, err } = await cli("views", slug);
  expect({ code, err }).toEqual({ code: 0, err: "" });
  expect(out.split("\n")).toEqual([
    expect.stringMatching(/^Last 7 days: 3 opens, 3 visitors\. .*do not count/),
    expect.stringContaining("your own"),
    "2026-12-24T09:00:00.000Z  Bo [31m Lee (bo@example.com)",
    "2026-12-23T09:00:00.000Z  cy@example.com  via link share_1",
    "2026-12-22T09:00:00.000Z  not signed in",
  ]);
  expect(out).not.toContain("192.0.2.7");
  const { value } = await cli("views", slug, "--json");
  expect(value).toEqual({ slug, views: page.opens, summary: { windowMs: 604_800_000, opens: 3, uniqueViewers: 3, lastViewedAt: page.opens[0].viewedAt } });
});

it("limits the list, and names the command that shows more", async ({ server }) => {
  const { slug, name, page } = await published(server);
  page.opens = [open(3), open(2), open(1)];
  const { value, err } = await cli("views", slug, "--limit", "2", "--json");
  expect(value.views).toHaveLength(2);
  expect(err).toContain(`reslope --account=${name} views --limit 500 --json ${slug}`);
  expect((await cli("views", slug, "--limit", "3")).out).toContain("1970-01-01T00:00:00.001Z");
  for (const limit of ["0", "501", "1.5", "all"]) expect((await cli("views", slug, "--limit", limit)).code, limit).toBe(2);
});

it("needs a personal sign-in", async ({ server }) => {
  vi.stubEnv("RESLOPE_URL", server.url);
  expect((await cli("comments", "policy", "bay")).code).toBe(3);
  expect((await cli("views", "bay")).code).toBe(3);
  expect(server.state.requests).toEqual([]);
});
