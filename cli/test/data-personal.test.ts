import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { controls, nasty } from "./administrator.js";

const base = "https://example.test/mounted", mine = "data/users/u_me/private/activities/run", review = "a".repeat(64), all = "b".repeat(64);
beforeEach(() => { for (const [key, value] of Object.entries({ RESLOPE_TOKEN: "fixture-token", RESLOPE_TENANT: "", RESLOPE_SHARE_TOKEN: "" })) vi.stubEnv(key, value); });
afterEach(() => vi.unstubAllEnvs());

type Answer = (body: Record<string, unknown>) => Response | undefined;
async function cli(args: string[], answer: Answer = () => undefined, { shared = false, writable = true, ask }: { shared?: boolean; writable?: boolean; ask?: (question: string) => Promise<string> } = {}) {
  const out: string[] = [], err: string[] = [], sent: { path: string; body: Record<string, unknown>; version: string | null }[] = [];
  const summary = { path: "scores/u_me/activities/run", data: { sport: nasty } };
  const send = (async (input: string, init: RequestInit) => {
    const url = new URL(input), path = url.pathname.split("/data/")[1];
    if (!path) return Response.json({ user: { id: "me" }, token: { access: "full" } });
    const body = JSON.parse(String(init.body));
    sent.push({ path, body, version: url.searchParams.get("version_id") });
    return answer(body) ?? Response.json(body.action === "review" ? { writable, review: all, records: [{ path: mine, review, preview: shared ? null : summary, shared: shared ? summary : null }] }
      : body.action === "export" ? { documents: [{ path: mine }] } : path === "runtime" ? true : { ok: true });
  }) as typeof fetch;
  const code = await run(["--base", base, "data", ...args], { out: line => out.push(line), err: line => err.push(line), stdin: async () => "", ask },
    (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: send, sleep: async () => {} }));
  const json = args.includes("--json");
  return { code, out: out.join("\n"), sent, value: json && out.length ? JSON.parse(out.join("\n")) : undefined, error: json && code ? JSON.parse(err.at(-1)!).error : undefined };
}
const changes = (sent: { body: Record<string, unknown> }[]) => sent.map(row => row.body).filter(body => body.action !== "review");

it("runtime sends each question with its own fields, and refuses a wrong one before any request", async () => {
  expect(await cli(["runtime", "club", "can", "write", "docs/one", "--version-id", "v1", "--json"])).toMatchObject({ code: 0, value: { slug: "club", action: "can", result: true },
    sent: [{ path: "runtime", version: "v1", body: { action: "can", operation: "write", path: "docs/one" } }] });
  expect((await cli(["runtime", "club", "profiles", "u_a", "u_b"])).sent[0].body).toEqual({ action: "profiles", ids: ["u_a", "u_b"] });
  expect((await cli(["runtime", "club", "search", "Ann"])).sent[0].body).toEqual({ action: "search", query: "Ann" });
  for (const wrong of [["can", "write"], ["can", "change", "docs/one"], ["profiles"], ["search"], ["roles", "x"], ["connector_run"]])
    expect(await cli(["runtime", "club", ...wrong]), wrong.join(" ")).toMatchObject({ code: 2, sent: [] });
});

it("personal shows what sharing would publish, and sends exactly the reviewed code after a yes", async () => {
  const listed = await cli(["personal", "club"]);
  expect(listed.out).toContain("Sharing would publish scores/u_me/activities/run");
  expect(listed.out).not.toMatch(controls);
  const questions: string[] = [], ask = async (question: string) => { questions.push(question); return "yes"; };
  expect(changes((await cli(["personal", "club", "--share", mine], undefined, { ask })).sent)).toEqual([{ action: "share", path: mine, review }]);
  expect(questions[0]).toContain("Share this summary?");
  expect(await cli(["personal", "club", "--share", mine], undefined, { ask: async () => "no" })).toMatchObject({ code: 1, sent: [{ body: { action: "review" } }] });
  expect(changes((await cli(["personal", "club", "--withdraw", mine, "--yes"], undefined, { shared: true })).sent)).toEqual([{ action: "withdraw", path: mine, review }]);
  expect(changes((await cli(["personal", "club", "--delete", mine, "--yes"])).sent)).toEqual([{ action: "delete", path: mine, review }]);
  expect(changes((await cli(["personal", "club", "--delete-all", "--yes"])).sent)).toEqual([{ action: "delete_all", review: all }]);
});

it("personal changes nothing without an answer, for a dry run, or when it cannot", async () => {
  expect(await cli(["personal", "club", "--share", mine, "--json"])).toMatchObject({ code: 2, sent: [] });
  expect(await cli(["personal", "club", "--share", mine, "--delete-all", "--yes"])).toMatchObject({ code: 2, sent: [] });
  expect(await cli(["personal", "club", "--yes"])).toMatchObject({ code: 2, sent: [] });
  const dry = await cli(["personal", "club", "--delete-all", "--dry-run", "--json"]);
  expect(dry).toMatchObject({ code: 0, value: { action: "delete_all", dryRun: true, records: [{ path: mine }] } });
  expect(changes(dry.sent)).toEqual([]);
  for (const [args, options, code] of [[["--share", "other"], {}, "not_found"], [["--share", mine], { shared: true }, "already_shared"], [["--withdraw", mine], {}, "not_shared"], [["--delete", mine], { writable: false }, "forbidden"]] as const) {
    const found = await cli(["personal", "club", ...args, "--yes", "--json"], undefined, options);
    expect(found).toMatchObject({ code: 1, error: { code } });
    expect(changes(found.sent)).toEqual([]);
  }
});

it("personal sends a change once, and says when something changed meanwhile or the answer was lost", async () => {
  const conflict = await cli(["personal", "club", "--share", mine, "--yes", "--json"], ({ action }) => action === "share" ? Response.json({ error: "changed", code: "conflict" }, { status: 409 }) : undefined);
  expect(conflict).toMatchObject({ code: 4, error: { code: "conflict", next: `reslope --base=${base} data personal club` } });
  const lost = await cli(["personal", "club", "--share", mine, "--yes", "--json"], ({ action }) => { if (action === "share") throw new TypeError("socket closed"); return undefined; });
  expect(lost).toMatchObject({ code: 1, error: { message: expect.stringContaining("may have happened") } });
  expect(changes(lost.sent)).toHaveLength(1);
});

it("personal exports the complete documents", async () => {
  expect(await cli(["personal", "club", "--export", "--json"])).toMatchObject({ code: 0, value: { documents: [{ path: mine }] }, sent: [{ body: { action: "export" } }] });
});
