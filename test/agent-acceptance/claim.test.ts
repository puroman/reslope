import { expect, it, vi } from "vitest";
import { POST as publishHttp } from "@/lib/application/site-collection";
import { account, member, open, origin } from "../remote-mcp/session";

/** Publishes without an account, as a computer that keeps its proof between calls. */
async function visitor() {
  let cookie = "";
  async function publish(title: string) {
    const response = await publishHttp(new Request(origin + "/api/v1/artifacts", {
      method: "POST", headers: { origin, "content-type": "application/json", cookie },
      body: JSON.stringify({ mode: "paste", title, html: "<h1>" + title + "</h1>" }),
    }));
    expect(response.status).toBeLessThan(300);
    cookie ||= response.headers.get("set-cookie")!.split(";")[0];
    return (await response.json()).slug as string;
  }
  const first = await publish("Tide table");
  return { publish, first, cookie };
}
const slugs = (rows: { slug: string }[]) => rows.map(row => row.slug).sort();

it("reports a trial deadline at publish and keeps the artifact after an MCP claim", async () => {
  vi.stubEnv("RESLOPE_CLOUD", "on");
  vi.stubEnv("RESLOPE_HOSTED_TRIALS", "on");
  const start = Date.now();
  const response = await publishHttp(new Request(origin + "/api/v1/artifacts", {
    method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ mode: "paste", html: "<h1>Forecast</h1>" }),
  }));
  const { expiresAt, slug } = await response.json();
  expect(expiresAt).toBeGreaterThanOrEqual(start + 86_400_000);
  expect(expiresAt).toBeLessThanOrEqual(Date.now() + 86_400_000);
  const agent = await open((await account("author")).token, response.headers.get("set-cookie")!.split(";")[0]);
  const { artifacts } = await agent.ok("claim_list");
  expect(await agent.ok("claim", { artifact_ids: [artifacts[0].id] })).toMatchObject({ slugs: [slug] });
  const { expireAnonymousSitesJob } = await import("@/lib/admin");
  expect(await expireAnonymousSitesJob({ now: expiresAt })).toEqual({ expired: 0 });
  expect((await agent.ok("read", { slug })).text).toContain("Forecast");
});

it("lists work published without an account and claims only the chosen artifact", async () => {
  const mine = await visitor(), second = await mine.publish("Wind log"), other = await visitor();
  const person = await account("author"), agent = await open(person.token, mine.cookie);

  const waiting = await agent.ok("claim_list");
  expect(slugs(waiting.artifacts)).toEqual([mine.first, second].sort());
  expect(waiting).toMatchObject({ workspace: { id: "init" } });
  expect(waiting.notice).toBeUndefined();
  expect((await agent.ok("find")).owned).toEqual([]);

  const chosen = waiting.artifacts.find((row: { slug: string }) => row.slug === mine.first);
  const foreign = (await (await open(person.token, other.cookie)).ok("claim_list")).artifacts[0];
  const claim = { artifact_ids: [chosen.id, foreign.id] };
  expect(await agent.ok("claim", claim)).toMatchObject({ claimed: 1, slugs: [mine.first], workspace: { id: "init" } });
  expect(slugs((await agent.ok("find")).owned)).toEqual([mine.first]);
  expect((await agent.ok("read", { slug: mine.first })).text).toContain("Tide table");
  expect(slugs((await agent.ok("claim_list")).artifacts)).toEqual([second]);
  expect(await agent.ok("claim", claim)).toMatchObject({ claimed: 0, slugs: [] });
});

it("finds anonymous work by its proof, apart from the account's own", async () => {
  const mine = await visitor(), person = await account("author"), agent = await open(person.token, mine.cookie);
  const own = await agent.ok("publish", { title: "Signed in", html: "<p>Mine</p>", visibility: "private" });
  const listed = await agent.ok("find", { scope: "anonymous" });
  expect(slugs(listed.owned)).toEqual([mine.first]);
  expect(listed.permissions[mine.first].canEditContent).toBe(true);
  expect(slugs((await agent.ok("find")).owned)).toEqual([own.slug]);
  await agent.refused("find", { scope: "anonymous", cursor: "next" });
  vi.stubEnv("RESLOPE_PUBLIC_URL", origin);
  expect((await agent.refused("find", { scope: "anonymous" })).error).toContain("reslope_claim_list");
});

it("gives nothing away without the proof, for another workspace or to a session cookie", async () => {
  const mine = await visitor(), person = await account("author"), agent = await open(person.token, mine.cookie);
  const [{ id }] = (await agent.ok("claim_list")).artifacts;
  const stranger = await member("reader");
  expect(await stranger.ok("claim_list")).toMatchObject({ artifacts: [], notice: expect.stringContaining("reslope mcp") });
  expect(await stranger.ok("find", { scope: "anonymous" })).toMatchObject({ owned: [], notice: expect.any(String) });
  await stranger.refused("claim", { artifact_ids: [id] });
  await agent.refused("claim", { artifact_ids: [id], tenant_id: "elsewhere" });
  await agent.refused("claim", { artifact_ids: [] });
  await expect(open("", person.headers.cookie + "; " + mine.cookie)).rejects.toThrow();
  expect(slugs((await agent.ok("claim_list")).artifacts)).toEqual([mine.first]);
});
