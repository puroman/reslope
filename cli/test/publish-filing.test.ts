import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { expect, vi } from "vitest";
import { signedIn } from "../src/accounts.js";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import type { FakeServer } from "./fake-server.js";
import { it, put } from "./workspace.js";

const EMAIL = "ann@example.com", OWNER = "account_" + EMAIL, page = "<html><body>Tide</body></html>";
const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(8)]), card = '{"headline":"It\'s high tide"}';
const TAGS = ["--tag", "Project: Cloud", "--tag", "type:report"];

async function desk(dir: string, server: FakeServer) {
  await signedIn(server.url, server.token(EMAIL), { email: EMAIL });
  server.state.filing.set(OWNER, { folders: [{ id: "fld_1", name: "Atlases", createdAt: 1 }, { id: "fld_2", name: "Drafts", createdAt: 1 }], assign: {} });
  const file = put(dir, "tide.html", page), picture = put(dir, "card.png", png);
  async function cli(args: string[], send: typeof fetch = fetch) {
    const out: string[] = [], err: string[] = [];
    const code = await run(args, { out: line => out.push(line), err: line => err.push(line), stdin: async () => page },
      (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: send, sleep: async () => {} }));
    return { code, out, err };
  }
  async function publish(args: string[], send?: typeof fetch) {
    const { code, out, err } = await cli(["publish", file, "--json", ...args], send);
    return { code, value: out.length ? JSON.parse(out.join("\n")) : undefined, error: err.length ? JSON.parse(err.at(-1)!).error as { code: string; message: string; next?: string } : undefined };
  }
  const state = () => { const found = [...server.state.sites.values()]; expect(found).toHaveLength(1); const { slug, tags, preview } = found[0]; return { slug, tags, preview: preview?.source, folder: server.state.filing.get(OWNER)!.assign[slug] }; };
  const writes = (from = 0) => server.state.requests.slice(from).filter(row => row.method !== "GET").map(row => row.method + " " + row.path.replace(/artifacts\/[^/]+\//, "artifacts/SLUG/"));
  return { cli, publish, file, picture, state, writes, everything: [...TAGS, "--card-png", picture, "--folder", "fld_1"] };
}
type Rule = [path: RegExp, reply: () => Response | Promise<Response>, method?: string];
const between = (...rules: Rule[]): typeof fetch => async (url, init) => {
  const hit = rules.find(([path, , method = "PUT"]) => (init?.method ?? "GET") === method && path.test(new URL(String(url)).pathname));
  return hit ? hit[1]() : fetch(url, init);
};
const refuse = (error: string, status = 403) => () => Response.json({ error }, { status, headers: { "Reslope-Api-Version": "1" } });
/** The words of a printed command, as a shell reads them. */
const words = (command: string) => [...command.matchAll(/(?:'[^']*'|\\'|[^\s'\\])+/g)].map(([word]) => word.replace(/'([^']*)'|\\'/g, (_, text) => text ?? "'")).slice(1);
const finishers = (message: string) => [...message.matchAll(/(?:Finish it with|replace it): (.*)/g)].map(([, line]) => line);

it("publishes with tags, a card and a folder, after the content and without the advice to make a card", async ({ dir, server }) => {
  const { publish, state, writes, everything } = await desk(dir, server);
  const { code, value } = await publish(everything);
  expect(code).toBe(0);
  expect(value).toMatchObject({ tags: ["project:cloud", "type:report"], preview: { source: "png", revision: 1 }, folderId: "fld_1", notSaved: [] });
  expect(value).not.toHaveProperty("previewNextStep");
  expect(state()).toEqual({ slug: value.slug, tags: ["project:cloud", "type:report"], preview: "png", folder: "fld_1" });
  expect(writes()).toEqual(["POST /api/v1/artifacts", "PUT /api/v1/artifacts/SLUG/tags", "PUT /api/v1/artifacts/SLUG/preview", "PUT /api/v1/me/folders/assignments"]);
});

it("takes a card as JSON or HTML, says what it saved, and still advises a card without one", async ({ dir, server }) => {
  const { cli, publish, file } = await desk(dir, server);
  const { code, out } = await cli(["publish", file, ...TAGS, "--card", card, "--folder", "fld_1", "--title", "One"]);
  expect(code).toBe(0);
  expect(out).toEqual(expect.arrayContaining(["  tags: project:cloud, type:report", "  card: card", "  folder: fld_1"]));
  expect(out.join("\n")).not.toContain("feed visual");
  expect((await publish(["--card-html", put(dir, "card.html", "<!doctype html><h1>Tide</h1>"), "--title", "Two"])).value.preview.source).toBe("html");
  expect((await publish([...TAGS, "--title", "Three"])).value).toHaveProperty("previewNextStep");
});

it("passes the same structured cover through publish and preview", async ({ dir, server }) => {
  const { cli, publish } = await desk(dir, server);
  const cover = { template: "dashboard", series: [9, 0, 5], summary: "Tide heights" };
  const requests: unknown[] = [];
  const send: typeof fetch = async (url, init) => {
    if (init?.method === "PUT" && new URL(String(url)).pathname.endsWith("/preview")) {
      requests.push(JSON.parse(String(init.body)));
    }
    return fetch(url, init);
  };
  const first = await publish(["--card", JSON.stringify(cover)], send);
  expect(first.code).toBe(0);
  expect(first.value).not.toHaveProperty("previewNextStep");
  expect((await cli(["preview", first.value.slug, "--card", JSON.stringify(cover)], send)).code).toBe(0);
  expect(requests).toEqual([{ card: cover }, { card: cover }]);
});

it("asks and prints nothing new without the options", async ({ dir, server }) => {
  const { publish, writes } = await desk(dir, server), { value } = await publish(["--operation-key", "tide-1"]);
  for (const name of ["tags", "newTags", "preview", "folderId", "notSaved"]) expect(value).not.toHaveProperty(name);
  expect(writes()).toEqual(["POST /api/v1/artifacts"]);
  expect(server.state.requests.some(row => /folders|summary|tags/.test(row.path))).toBe(false);
});

it("refuses wrong input before anything is sent", async ({ dir, server }) => {
  const { publish, cli, picture, writes } = await desk(dir, server), large = put(dir, "large.png", Buffer.concat([png, Buffer.alloc(2 * 1024 * 1024)]));
  const wrong: [string[], RegExp][] = [
    [["--tag", ""], /not a tag/], [["--tag", "type:"], /not a tag/], [["--tag", "a,b"], /own --tag/],
    [Array.from({ length: 21 }, (_, n) => ["--tag", "t" + n]).flat(), /At most 20/],
    [["--operation-key", "deck-tide", "--card", JSON.stringify({ template: "report", image: png.toString("base64") })], /template.*image/],
    [["--card", ""], /must be JSON/], [["--card", "[]"], /JSON object/], [["--card", "null"], /JSON object/],
    [["--card-png", ""], /Cannot read the card/], [["--card-png", join(dir, "none.png")], /Cannot read the card/], [["--card-png", dir], /Cannot read the card/],
    [["--card-png", put(dir, "text.png", "text")], /not a PNG/], [["--card-png", large], /larger than 2 MiB/],
    [["--card-html", put(dir, "empty.html", "")], /not an HTML/], [["--card-html", picture], /not an HTML/], [["--card-html", put(dir, "large.html", "<p>" + "a".repeat(256 * 1024))], /larger than 256 KiB/],
    [["--card", card, "--card-png", picture], /Choose one/], [["--folder", " "], /needs a folder ID/],
  ];
  for (const [args, message] of wrong) expect(await publish(args), args.join(" ").slice(0, 80)).toMatchObject({ code: 2, value: undefined, error: { code: "usage", message: expect.stringMatching(message) } });
  const pdf = await cli(["publish", put(dir, "tide.pdf", "%PDF"), "--card", card]);
  expect(pdf).toMatchObject({ code: 2, out: [], err: [expect.stringContaining("keeps its cover")] });
  expect(writes()).toEqual([]);
});

it("refuses a folder that is unknown, shared, or that nobody can tell about", async ({ dir, server }) => {
  const { publish, writes } = await desk(dir, server);
  expect(await publish(["--folder", "fld_9"])).toMatchObject({ code: 1, value: undefined, error: { code: "not_found", next: expect.stringMatching(/ folders list$/) } });
  for (const reply of [refuse("no", 500), refuse("no"), () => Response.json({})])
    expect(await publish(["--folder", "fld_1"], between([/\/sharing\/summary$/, reply, "GET"]))).toMatchObject({ code: 2, error: { code: "sharing_would_change", message: expect.stringContaining("did not say whether") } });
  server.state.scopes.set("fld_1", { enabled: true, token: "t", audience: "tenant", comments: true });
  const { code, value, error } = await publish(["--folder", "fld_1"]);
  expect({ code, value }).toEqual({ code: 2, value: undefined });
  expect(error!.message).toMatch(/"Atlases" \(fld_1\) is shared.* reslope publish without --folder, then reslope --account=\S+ set --folder=fld_1 SLUG/);
  expect(writes()).toEqual([]);
});

for (const [name, path] of [["tags", /\/tags$/], ["card", /\/preview$/], ["folder", /\/assignments$/]] as const) {
  it(`saves the rest when the ${name} fails, and its command finishes it`, async ({ dir, server }) => {
    const { cli, publish, state, everything } = await desk(dir, server);
    const { code, value, error } = await publish(everything, between([path, refuse("no\u001b[2J\nnow")]));
    expect({ code, notSaved: value.notSaved }).toEqual({ code: 5, notSaved: [name + ": error 403: no [2J now"] });
    expect(error).toMatchObject({ code: "partly_done", next: finishers(error!.message)[0] });
    const all = { slug: value.slug, tags: ["project:cloud", "type:report"], preview: "png", folder: "fld_1" };
    expect(state()).toEqual({ ...all, [name === "card" ? "preview" : name]: undefined });
    if (name === "card") {
      expect(error!.next).toContain("--expected-version");
      expect(error!.next).toContain("--expected-preview-revision");
    }
    expect((await cli(words(error!.next!))).code).toBe(0);
    expect(state()).toEqual(all);
  });

  it(`never says that the ${name} is saved when the answer was lost`, async ({ dir, server }) => {
    const { publish, everything } = await desk(dir, server);
    for (const [index, reply] of [() => { throw new TypeError("connection lost"); }, refuse("", 503), () => Response.json({})].entries()) {
      const { code, value, error } = await publish([...everything, "--title", "Tide " + index], between([path, reply]));
      expect({ code, notSaved: value.notSaved }).toEqual({ code: 5, notSaved: [expect.stringMatching(new RegExp(`^${name}: .*may have been saved all the same`))] });
      expect(error!.message).not.toMatch(/rerun/i);
      expect(value).not.toHaveProperty({ tags: "tags", card: "preview", folder: "folderId" }[name]);
    }
  });
}

it("names one command for each when several fail, also besides the description", async ({ dir, server }) => {
  const { cli, publish, state } = await desk(dir, server);
  const { code, value, error } = await publish([...TAGS, "--card", card, "--folder", "fld_1", "--description", "Low"], between([/\/(tags|preview|assignments|description)$/, refuse("no")]));
  expect({ code, notSaved: value.notSaved, next: error!.next }).toEqual({ code: 5, notSaved: ["tags", "card", "folder"].map(name => name + ": error 403: no"), next: undefined });
  expect(error!.message).toContain("set --description=Low");
  const commands = finishers(error!.message);
  expect(commands).toHaveLength(3);
  for (const command of commands) expect((await cli(words(command))).code, command).toBe(0);
  expect(state()).toEqual({ slug: value.slug, tags: ["project:cloud", "type:report"], preview: "card", folder: "fld_1" });
});

it("does not confirm a change of sharing when the folder was shared meanwhile", async ({ dir, server }) => {
  const { publish, state, writes } = await desk(dir, server);
  const { code, error } = await publish(["--folder", "fld_1"], between([/\/artifacts$/, () => {
    server.state.scopes.set("fld_1", { enabled: true, token: "t", audience: "tenant", comments: true });
    return fetch(server.url + "/api/v1/artifacts", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + server.token(EMAIL) }, body: JSON.stringify({ mode: "paste", html: page }) });
  }, "POST"]));
  expect(code).toBe(5);
  expect(error).toMatchObject({ message: expect.stringContaining("folder: the folder was shared meanwhile"), next: expect.stringContaining(" set --folder=fld_1 ") });
  expect(state().folder).toBeUndefined();
  expect(writes().some(row => row.includes("/sharing/"))).toBe(false);
});

for (const visibility of [[], ["--visibility", "team"]]) for (const elsewhere of [false, true]) {
  it(`a repeat with the same key only looks${visibility.length ? ", with --visibility" : ""}${elsewhere ? ", on another machine" : ""}`, async ({ dir, server }) => {
    const { publish, state, writes, everything } = await desk(dir, server), args = [...everything, ...visibility, "--operation-key", "tide-1"];
    const { slug } = (await publish(args)).value, from = server.state.requests.length;
    const again = () => { if (elsewhere) rmSync(join(process.env.RESLOPE_CONFIG_DIR!, "uploads"), { recursive: true }); return publish(args); };
    expect(await again()).toMatchObject({ code: 0, value: { slug, tags: ["project:cloud", "type:report"], preview: { source: "png" }, folderId: "fld_1", notSaved: [] } });
    const site = server.state.sites.get(slug)!, { assign } = server.state.filing.get(OWNER)!;
    site.tags = ["theirs"]; site.preview = { source: "html", revision: 2 }; assign[slug] = "fld_2";
    const { code, value, error } = await again();
    expect({ code, notSaved: value.notSaved, next: error!.next }).toEqual({ code: 5, notSaved: ["tags: now it is theirs", "card: now it is html", 'folder: now it is "Drafts" (fld_2)'], next: undefined });
    expect(finishers(error!.message)).toHaveLength(3);
    // Taken away is changed too.
    site.tags = []; site.preview = { source: "default", revision: 3 }; delete assign[slug];
    expect((await again()).value.notSaved).toEqual(["tags: now it is none", "card: now it is default", "folder: now it is none"]);
    expect(state()).toEqual({ slug, tags: [], preview: "default", folder: undefined });
    expect(writes(from).filter(row => row.startsWith("PUT"))).toEqual([]);
  });
}

it("a repeat makes a card that nobody has ever set, and leaves the rest to the commands", async ({ dir, server }) => {
  const { publish, state, everything } = await desk(dir, server), args = [...everything, "--operation-key", "tide-1"];
  expect((await publish(args, between([/\/(tags|preview|assignments)$/, refuse("no")]))).code).toBe(5);
  const { code, value } = await publish(args);
  expect({ code, notSaved: value.notSaved, preview: value.preview }).toEqual({ code: 5, notSaved: ["tags: now it is none", "folder: now it is none"], preview: { source: "png", revision: 1 } });
  expect(state()).toMatchObject({ preview: "png", folder: undefined });
});

it("saves everything after an attempt that published nothing, and only looks when the key cannot be checked", async ({ dir, server }) => {
  const { publish, state, everything } = await desk(dir, server), args = [...everything, "--operation-key", "tide-1"];
  expect(await publish(args, between([/\/artifacts$/, () => { throw new TypeError("connection lost"); }, "POST"]))).toMatchObject({ code: 1, value: undefined });
  expect((await publish(args)).code).toBe(0);
  expect(state()).toMatchObject({ preview: "png", folder: "fld_1" });
  const site = [...server.state.sites.values()][0];
  site.tags = ["theirs"];
  rmSync(join(process.env.RESLOPE_CONFIG_DIR!, "uploads"), { recursive: true });
  // The first question about the key gets no answer, the later ones of the publication do.
  let asked = 0;
  const { code } = await publish(args, async (url, init) => /\/operations\//.test(String(url)) && !asked++ ? Response.json({ error: "gone" }, { status: 404 }) : fetch(url, init));
  expect({ code, tags: site.tags }).toEqual({ code: 5, tags: ["theirs"] });
});

it("without a key, a repeat after an interrupted attempt gives the commands, and they finish it", async ({ dir, server }) => {
  const { cli, publish, state, everything } = await desk(dir, server);
  expect((await publish(everything, between([/\/artifacts$/, () => { throw new TypeError("connection lost"); }, "POST"]))).code).toBe(1);
  const { code, error } = await publish(everything);
  expect({ code, message: error!.message }).toEqual({ code: 5, message: expect.stringContaining("may have saved") });
  for (const command of finishers(error!.message)) expect((await cli(words(command))).code, command).toBe(0);
  expect(state()).toMatchObject({ tags: ["project:cloud", "type:report"], preview: "png", folder: "fld_1" });
});

it("gives no next for RESLOPE_TOKEN, and says that the command needs it", async ({ dir, server }) => {
  const { publish } = await desk(dir, server);
  vi.stubEnv("RESLOPE_URL", server.url);
  vi.stubEnv("RESLOPE_TOKEN", server.token(EMAIL));
  const { code, error } = await publish(TAGS, between([/\/tags$/, refuse("no")]));
  expect({ code, next: error!.next }).toEqual({ code: 5, next: undefined });
  expect(error!.message).toContain("(with the same RESLOPE_TOKEN)");
});

it("rejects an empty preview guard before an edit or removal can reach the server", async ({ dir, server }) => {
  const { cli } = await desk(dir, server);
  const send = vi.fn(async () => refuse("unexpected request")());
  for (const option of ["--expected-recommendation", "--expected-version", "--expected-preview-revision"]) {
    for (const args of [["--card", '{"template":"research"}'], ["--clear"]]) {
      const result = await cli(["preview", "example", option, "", ...args], send);
      expect(result.code).not.toBe(0);
      expect(result.err.join(" ")).toContain(option);
    }
  }
  expect(send).not.toHaveBeenCalled();
});

it("passes the optional library version guard on both preview edits and removal", async ({ dir, server }) => {
  const { cli, publish, state } = await desk(dir, server);
  expect((await publish([])).code).toBe(0);
  const seen: [string, string | null][] = [];
  for (const flags of [["--card", '{"template":"research","useDescription":true}'], ["--clear"]]) {
    const run = await cli(["preview", state().slug, "--expected-recommendation", "current/id", ...flags], async (url, init) => {
      const request = new URL(String(url));
      if (request.pathname.endsWith("/preview")) seen.push([init?.method ?? "GET", request.searchParams.get("expected_recommendation")]);
      return fetch(url, init);
    });
    expect(run.code).toBe(0);
  }
  expect(seen).toEqual([["PUT", "current/id"], ["DELETE", "current/id"]]);
});

it("ties the first preview write to just the new publication and an untouched card", async ({ dir, server }) => {
  const { publish, state } = await desk(dir, server);
  let query: URLSearchParams | undefined;
  const sent = await publish(["--card", JSON.stringify({ template: "report", facts: ["49%"] })], async (url, init) => {
    const request = new URL(String(url));
    if (init?.method === "PUT" && request.pathname.endsWith("/preview")) {
      query = request.searchParams;
      return refuse("The version changed", 409)();
    }
    return fetch(url, init);
  });
  expect(sent.code).toBe(5);
  const [created] = server.state.sites.values();
  expect(query?.get("expected_version")).toBe(created.versions[0].id);
  expect(query?.get("expected_preview_revision")).toBe("0");
  expect(query?.has("expected_recommendation")).toBe(false);
  expect(sent.error?.next).toContain("preview");
  expect(sent.error?.next).not.toContain("--card");
  expect(sent.error?.message).toContain("Inspect");
  expect(state().preview).toBeUndefined();
});

it("checks the illustration itself on replay and never overwrites a different card", async ({ dir, server }) => {
  const { publish, writes } = await desk(dir, server);
  const args = ["--operation-key", "deck-tide", "--card", JSON.stringify({ template: "report", facts: [" 84% "] })];
  const first = await publish(args);
  expect(first.code).toBe(0);
  const [created] = server.state.sites.values();
  const from = server.state.requests.length;
  const repeat = (fact: string, coverVersionId?: string) => publish(args, between([/\/preview$/, () => Response.json({
    source: "card", revision: 2, coverVersionId, card: { facts: [fact], template: "report" },
  }, { headers: { "Reslope-Api-Version": "1" } }), "GET"]));
  expect((await repeat("84%", created.versions[0].id)).code).toBe(0);
  expect((await repeat("84%", "another-version")).code).toBe(5);
  expect((await repeat("84%")).code).toBe(5);
  const changed = await repeat("62%", created.versions[0].id);
  expect(changed.code).toBe(5);
  expect(changed.value.notSaved).toHaveLength(1);
  expect(writes(from).filter(row => row.startsWith("PUT"))).toEqual([]);
});

it("compares every color and drawing mark on replay without depending on key order", async ({ dir, server }) => {
  const { publish, writes } = await desk(dir, server);
  const mark = { x: 40, y: 20, w: 100, h: 55, fill: "accent", angle: 12 };
  const colors = { paper: "#ffeccc", accent: "#3042d8" };
  const card = { template: "research", edition: 15, colors, artwork: [mark] };
  const args = ["--operation-key", "hand-drawn", "--card", JSON.stringify(card)];
  expect((await publish(args)).code).toBe(0);
  const [created] = server.state.sites.values();
  const from = server.state.requests.length;
  const repeat = (saved: typeof card) => publish(args, between([/\/preview$/, () => Response.json({
    source: "card", revision: 2, coverVersionId: created.versions[0].id, card: saved,
  }, { headers: { "Reslope-Api-Version": "1" } }), "GET"]));
  expect((await repeat({ ...card, artwork: [{ angle: 12, fill: "accent", h: 55, w: 100, y: 20, x: 40 }],
    colors: { accent: colors.accent, paper: colors.paper } })).code).toBe(0);
  expect((await repeat({ ...card, edition: 0 })).code).toBe(5);
  expect((await repeat({ ...card, colors: { ...colors, paper: "#ff9acc" } })).code).toBe(5);
  expect((await repeat({ ...card, artwork: [{ ...mark, x: 41 }] })).code).toBe(5);
  expect(writes(from).filter(row => row.startsWith("PUT"))).toEqual([]);
});

it("checks the contents of a plain card on replay", async ({ dir, server }) => {
  const { publish, writes } = await desk(dir, server);
  const args = ["--operation-key", "text-tide", "--card", JSON.stringify({ headline: "  Tides " })];
  expect((await publish(args)).code).toBe(0);
  const from = server.state.requests.length;
  const repeat = (headline: string) => publish(args, between([/\/preview$/, () => Response.json({
    source: "card", revision: 2, card: { headline },
  }, { headers: { "Reslope-Api-Version": "1" } }), "GET"]));
  expect((await repeat("Tides")).code).toBe(0);
  expect((await repeat("Storms")).code).toBe(5);
  expect(writes(from).filter(row => row.startsWith("PUT"))).toEqual([]);
});

it("replaces the automatic preview made by a new publication with visibility", async ({ dir, server }) => {
  const { publish } = await desk(dir, server);
  let guard: URLSearchParams | undefined;
  const sent = await publish(["--visibility", "private", "--card", JSON.stringify({ template: "todo" })], async (url, init) => {
    const request = new URL(String(url));
    if (request.pathname.endsWith("/preview")) {
      const [site] = server.state.sites.values();
      site.preview ??= { source: "auto", revision: 1 };
      if (init?.method === "PUT") guard = request.searchParams;
    }
    return fetch(url, init);
  });
  expect(sent.code).toBe(0);
  expect(sent.value.preview).toEqual({ source: "card", revision: 2 });
  expect(guard?.get("expected_preview_revision")).toBe("1");
  expect(guard?.get("expected_version")).toBe(sent.value.versionId);
});

it("an intervening manual preview stays in place, even on the first attempt", async ({ dir, server }) => {
  const { publish, writes } = await desk(dir, server);
  const sent = await publish(["--card", card], async (url, init) => {
    if (new URL(String(url)).pathname.endsWith("/preview")) {
      const [site] = server.state.sites.values();
      site.preview ??= { source: "html", revision: 2 };
    }
    return fetch(url, init);
  });
  expect(sent.code).toBe(5);
  expect(sent.error?.next).toMatch(/ preview \S+$/);
  expect(writes().some(line => line.endsWith("/preview"))).toBe(false);
});

it("a suggested retry cannot overwrite a preview that changed since the failure", async ({ dir, server }) => {
  const { publish, cli, state } = await desk(dir, server);
  const sent = await publish(["--card", card], between([/\/preview$/, refuse("unavailable")]));
  expect(sent.code).toBe(5);
  const [site] = server.state.sites.values();
  site.preview = { source: "png", revision: 1 };
  expect((await cli(words(sent.error!.next!))).code).not.toBe(0);
  expect(state().preview).toBe("png");
});

it("recognizes an unchanged embedded image on replay and refuses a different one", async ({ dir, server }) => {
  const { publish, writes } = await desk(dir, server);
  const args = ["--operation-key", "image-tide", "--card", JSON.stringify({ headline: "Tides", image: png.toString("base64") })];
  expect((await publish(args)).code).toBe(0);
  const from = server.state.requests.length;
  const repeat = (cardImageSha256?: string | null) => publish(args, between([/\/preview$/, () => Response.json({
    source: "card", revision: 1, card: { headline: "Tides" }, cardImageSha256,
  }, { headers: { "Reslope-Api-Version": "1" } }), "GET"]));
  expect((await repeat(createHash("sha256").update(png).digest("hex"))).code).toBe(0);
  expect((await repeat("0".repeat(64))).code).toBe(5);
  expect((await repeat(null)).code).toBe(5);
  // Older servers report just the card text, never the embedded bytes.
  expect((await repeat()).code).toBe(0);
  expect(writes(from).filter(row => row.startsWith("PUT"))).toEqual([]);
});
