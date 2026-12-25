import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, vi } from "vitest";
import { run, protectDashSlugs } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { hostKey, writeStoredConfig, writeToken } from "../src/config.js";
import { it, put } from "./workspace.js";
import type { FakeServer } from "./fake-server.js";

const example = "https://shelf.example.test";
const page = (dir: string) => put(dir, "chart.html", "<html><head></head><body>Tide</body></html>");

function terminal(options: { stdin?: string; fetch?: typeof fetch; shareToken?: string } = {}) {
  async function command(status: number, ...args: string[]) {
    const output: string[] = [], errors: string[] = [];
    const code = await run(args, {
      out: line => output.push(line), err: line => errors.push(line),
      stdin: async () => options.stdin ?? "", openUrl: async () => {},
    }, (baseUrl, token) => new ReslopeClient({ baseUrl, token, sleep: async () => {}, fetch: options.fetch, shareToken: options.shareToken }));
    expect(code, errors.join("\n")).toBe(status);
    return {
      output, text: output.join("\n"), error: errors.join("\n"), firstError: errors[0], lastError: errors.at(-1),
      last: output.at(-1), json: () => JSON.parse(output.at(-1)!),
    };
  }
  return {
    command,
    show: async (...args: string[]) => (await command(0, ...args)).last,
    json: async (...args: string[]) => (await command(0, "--json", ...args)).json(),
  };
}

function connected(server: FakeServer, stdin = "<p>Chart</p>") {
  writeStoredConfig({ baseUrl: server.url });
  writeToken(server.url, server.token());
  return terminal({ stdin });
}

async function chart(dir: string, server: FakeServer) {
  const cli = connected(server, "<html><body>New tide marks</body></html>");
  const file = page(dir);
  const { slug } = await cli.json("publish", file, "--share", "none");
  return { ...cli, file, slug };
}

it("explains how to select a server when none is configured", async ({ dir }) => {
  expect((await terminal().command(2, "list")).firstError).toMatch(/--base/);
});

for (const base of ["file:///local", "not a url"]) {
  it("refuses base " + base, async ({ dir }) => {
    const result = await terminal().command(2, "--base", base, "list");
    if (base.startsWith("file:")) expect(result.firstError).toMatch(/must start with http/);
  });
}

for (const args of [["list"], ["info", "chart", "--shares"]]) {
  it("requires login before " + args.join(" "), async ({ server }) => {
    const response = await terminal().command(3, "--base", server.url, ...args);
    expect(response.firstError).toContain("reslope login");
    expect(server.state.requests).toHaveLength(0);
  });
}

it("prints the device code first and persists the approved account for later commands", async ({ server, dir }) => {
  server.state.approveAfterPolls = 2;
  const { command, json } = terminal();
  const login = await command(0, "--base", server.url + "/", "login", "--no-open");
  expect(login.output[0]).toContain("ABCD-EFGH");
  expect(login.last).toContain("Signed in as dev@example.com");
  expect(server.state.requests.filter(request => request.path === "/api/v1/device/poll")).toHaveLength(2);
  const profile = join(dir, "profile");
  const token = join(profile, "tokens", hostKey(server.url));
  expect(statSync(token).mode & 0o777).toBe(0o600);
  expect(readFileSync(token, "utf8")).toMatch(/^ahp_/);
  expect(JSON.parse(readFileSync(join(profile, "config.json"), "utf8"))).toMatchObject({ baseUrl: server.url, email: "dev@example.com" });
  expect((await json("whoami")).user.email).toBe("dev@example.com");
  const file = page(dir);
  const published = await json("publish", file, "--title", "Harbor");
  expect(published).toMatchObject({ kind: "single", readerUrl: expect.stringMatching(/\/s\//), share: null });
  const plain = await command(0, "publish", file, "--share", "none");
  expect(plain.text).toMatch(/Published chart \(single, slug \w+\)/);
  expect(plain.text).not.toContain("share:");
  expect((await json("list")).owned.length).toBeGreaterThanOrEqual(2);
  const { slug } = published;
  const info = await json("info", slug);
  expect(info.files).toEqual(["chart.html"]);
  expect((await json("share", slug, "--policy", "passcode", "--expires", "7")).passcode).toBe("123456");
  const archive = join(dir, "chart.zip");
  const { versionId } = await json("export", slug, "-o", archive);
  expect(versionId).toBe(info.currentVersionId);
  expect(statSync(archive).size).toBeGreaterThan(0);
  const updated = await json("update", slug, file, "--expected-version", versionId);
  expect(updated.versionId).not.toBe(versionId);
  await json("rollback", slug, versionId);
  expect((await json("rename", slug, "Pilot book")).title).toBe("Pilot book");
  expect(await json("delete", slug)).toEqual({ deleted: true, slug });
  expect((await command(1, "info", slug)).error).toBe("error 404: site not found");
});

it("reports a stale export with exit four and recovery instructions", async ({ dir, server }) => {
  const { json, slug, command, file } = await chart(dir, server);
  const { versionId } = await json("export", slug, "-o", join(dir, "old.zip"));
  const update = ["update", slug, file, "--expected-version", versionId];
  await json(...update);
  expect((await command(4, ...update, "--operation-key", "another-try")).lastError).toMatch(/export again and retry/);
});

it("shows a guarded preview command on the first publish alone", async ({ server }) => {
  const { json } = connected(server, "<h1>Wind</h1>");
  const args = ["publish", "-", "--operation-key", "wind:morning"];
  const first = await json(...args);
  const id = server.state.sites.get(first.slug)!.versions.at(-1)!.id;
  expect(first.previewNextStep.command).toBe('reslope --account=127.0.0.1 preview --png "<local-file>" --expected-version ' + id + ' --expected-preview-revision 0 ' + first.slug);
  const replay = await json(...args);
  expect(replay.slug).toBe(first.slug);
  expect(replay.previewNextStep).toBeUndefined();
  const fresh = await terminal({ stdin: "<h1>Rain</h1>" }).command(0, "publish", "-");
  expect(fresh.text).toMatch(/reslope --account=\S+ preview /);
});

it("routes Live setup to stderr or structured output for both creation and replacement", async ({ dir, server }) => {
  vi.stubEnv("RESLOPE_TOKEN", server.token());
  const message = "Open the connector settings.";
  const connectors = [{ name: "posthog", host: "eu.posthog.com", state: "needs_approval" as const }];
  server.state.liveNextSteps = slug => ({ code: "live_setup", message, connectors, setupUrl: "/s/" + slug + "?panel=live" });
  const { command } = terminal({ stdin: "<h1>Live tide</h1>" });
  const execute = (...args: string[]) => command(0, "--base", server.url, ...args);
  const first = await execute("publish", "-");
  expect(first.error).toContain("?panel=live");
  expect(first.error).toContain("posthog (eu.posthog.com)");
  const result = (await execute("--json", "publish", "-")).json();
  const { slug } = result;
  const setupUrl = server.url + "/s/" + slug + "?panel=live";
  const expected = { setupUrl, connectors, code: "live_setup", message };
  expect(result.liveNextSteps).toEqual(expected);
  const file = page(dir);
  const update = () => ["update", slug, file, "--expected-version", server.state.sites.get(slug)!.versions.at(-1)!.id];
  expect((await execute("--json", ...update())).json().liveNextSteps).toEqual(expected);
  const human = await execute(...update());
  expect(human.error).toContain(setupUrl);
  expect(human.error).toContain("posthog (eu.posthog.com)");
});

it("changes the audience independently of creating and revoking a link", async ({ server }) => {
  const { json, show } = connected(server);
  const { slug } = await json("publish", "-");
  expect((await json("visibility", slug)).visibility).toBe("private");
  expect((await json("visibility", slug, "unlisted")).visibility).toBe("unlisted");
  const audience = await show("visibility", slug, "team");
  expect(audience).toContain("team: ");
  expect(audience).toContain("(People signed in with @example.com)");
  expect(server.state.shares).toHaveLength(0);
  await json("share", slug);
  expect(await show("visibility", slug, "private")).toContain("not revoked");
  expect(server.state.shares).toHaveLength(1);
  await json("revoke-share", slug, server.state.shares[0].id);
  expect(server.state.shares).toHaveLength(0);
});

it("joins description words and reports a card revision followed by the default", async ({ server }) => {
  const { json, show } = connected(server);
  const { slug } = await json("publish", "-");
  const words = ["North", "Sea", "chart"];
  expect(await show("description", slug, ...words)).toBe(words.join(" "));
  expect((await json("description", slug)).description).toBe(words.join(" "));
  const card = JSON.stringify({ headline: "Tides", facts: ["Low water"] });
  expect(await show("preview", slug, "--card", card)).toBe("preview: card (revision 1)");
  expect(await show("preview", slug, "--clear")).toBe("preview: default");
});

for (const args of [
  ["visibility", "chart", "invalid"], ["share", "chart", "--policy", "bogus"],
  ["preview", "chart", "--auto", "--page"], ["preview", "chart", "--card", "null"], ["preview", "chart", "--card", "[1]"],
  ["update", "chart"], ["update", "chart", "chart.html", "--title", "ambiguous"], ["find", "chart", "--limit", "0"],
  ["update", "chart", "--expected-version", "ver_before", "--description", "text"],
]) {
  it("rejects " + args.join(" "), async ({ dir, server }) => {
    const { slug, command, file } = await chart(dir, server);
    const start = server.state.requests.length;
    const input = args.map(arg => arg === "chart" ? slug : arg === "chart.html" ? file : arg);
    await command(2, ...input);
    expect(server.state.requests).toHaveLength(start);
  });
}

for (const encoding of ["base64", "utf8"] as const) {
  it("replays a partially successful " + encoding + " publication byte for byte", async ({ dir, server }) => {
    vi.stubEnv("RESLOPE_TOKEN", server.token("publisher@example.test"));
    const input = page(dir);
    if (encoding === "utf8") vi.stubEnv("RESLOPE_ONE_SHOT_LIMIT", String(statSync(input).size));
    const attempts: { key: string | null; body: { files: { content: string }[] } }[] = [];
    const { command } = terminal({ fetch: async (address, init) => {
      if (String(address).endsWith("/artifacts/route/sharing")) return Response.json({ url: "/s/route", visibility: "private", access: "team" });
      if (!String(address).endsWith("/api/v1/publications")) return fetch(address, init);
      const key = new Headers(init?.headers).get("idempotency-key");
      attempts.push({ key, body: JSON.parse(String(init?.body)) });
      const effect = attempts.length === 1 ? { descriptionError: "The description was not applied" } : { description: "Route plan" };
      return Response.json({ slug: "route", url: "/s/route", kind: "single", title: "Route", versionId: "ver_route",
        visibility: "private", access: "team", ...effect });
    } });
    const args = ["--base", server.url, "publish", input, "--operation-key", "route-" + encoding, "--visibility", "team", "--description", "Route plan"];
    const partial = await command(5, "--json", ...args);
    expect(partial.json()).toMatchObject({ kind: "single", route: "file", visibility: "private", access: "team", versionId: "ver_route",
      descriptionError: "The description was not applied" });
    expect(partial.lastError).toMatch(/description.*Rerun the same command/);
    vi.stubEnv("RESLOPE_ONE_SHOT_LIMIT", "1");
    expect((await command(0, ...args)).output).toContain("  access: team (copying does not change access)");
    expect(attempts).toHaveLength(2);
    const [first, second] = attempts;
    expect(first.key).toBeTruthy();
    expect(first.body).toMatchObject({ visibility: "team", description: "Route plan", files: [{ path: "chart.html", encoding }] });
    expect(Buffer.from(first.body.files[0].content, encoding)).toEqual(readFileSync(input));
    expect(second).toEqual(first);
  });
}

it("finds an owned page by its new title without making a version", async ({ dir, server }) => {
  const { json, slug } = await chart(dir, server);
  expect((await json("find")).owned).toContainEqual(expect.objectContaining({ slug }));
  const { currentVersionId } = await json("info", slug);
  expect((await json("update", slug, "--title", "Lighthouse map")).title).toBe("Lighthouse map");
  expect((await json("find", "Lighthouse")).results).toContainEqual(expect.objectContaining({ slug }));
  expect((await json("info", slug)).currentVersionId).toBe(currentVersionId);
  expect((await json("find", "--limit", "2")).owned).toBeInstanceOf(Array);
});

it("edits the selected file from stdin and refuses a second edit against the old version", async ({ dir, server }) => {
  const { json, slug, command } = await chart(dir, server);
  const { files, currentVersionId } = await json("info", slug);
  const edit = ["edit", slug, "-", "--file", files[0], "--expected-version", currentVersionId];
  await json(...edit);
  expect((await json("read", slug)).text).toContain("New tide marks");
  await command(4, ...edit);
  expect((await json("fork", slug)).slug).not.toBe(slug);
  await json("share", slug);
  expect((await json("info", slug, "--shares")).shares).toHaveLength(1);
});

it("uses the paste route for standard input", async ({ server }) => {
  const { json } = connected(server);
  expect((await json("publish", "-", "--share", "none")).route).toBe("paste");
});

it("searches by two words and distinguishes text, HTML and bounded output", async ({ dir, server }) => {
  const file = put(dir, "birds.html", "<html><head><title>Egret notes</title></head><body>the egret nesting season</body></html>");
  const { json, command, show } = connected(server);
  const { slug } = await json("publish", file, "--share", "none");
  const { results } = await json("search", "egret", "nesting");
  expect(results).toContainEqual(expect.objectContaining({ slug }));
  expect(results[0].url).toMatch(/^http/);
  expect(await show("search", "unrecorded-species")).toBe("no matches");
  expect(await show("read", slug)).toContain("egret nesting season");
  const { files } = await json("info", slug);
  const raw = await json("read", slug, "--file", files[0]);
  expect(raw.text).toContain("<title>Egret notes</title>");
  expect(raw.url).toMatch(/^http/);
  const cut = await command(0, "read", slug, "--max-chars", "5");
  expect(cut.last).toHaveLength(5);
  expect(cut.lastError).toMatch(/truncated/);
});

it("explains why a reader sees metadata without filenames", async ({ dir, server }) => {
  const { json, command, slug } = await chart(dir, server);
  vi.stubEnv("RESLOPE_TOKEN", server.token("reader@example.test"));
  expect((await command(0, "info", slug)).text).toContain("files: not shown (reading file names and source needs edit access)");
  const info = await json("info", slug);
  expect(info).toMatchObject({ slug, sourceAccess: false });
  expect(info).not.toHaveProperty("files");
});

it("allows description edits and clearing without a revision until the file changes", async ({ dir, server }) => {
  const file = page(dir);
  const { show, json } = connected(server);
  const initial = await json("publish", file, "--description", "Spring tides");
  const { slug } = initial;
  expect(initial.description).toBe("Spring tides");
  expect((await json("description", slug)).description).toBe("Spring tides");
  const version = (await json("info", slug)).currentVersionId;
  expect(await show("update", slug, "--description", "Summer tides")).toBe("Description of " + slug + ": Summer tides");
  expect(await json("update", slug, "--title", "Tides", "--description", "")).toMatchObject({ title: "Tides", description: null });
  expect((await json("info", slug)).currentVersionId).toBe(version);
  const result = await json("update", slug, file, "--expected-version", version, "--description", "June");
  expect(result.description).toBe("June");
  expect(result.versionId).not.toBe(version);
});

it("prefers a revoked environment credential to a working saved token", async ({ server }) => {
  const { command } = connected(server);
  vi.stubEnv("RESLOPE_TOKEN", "ahp_withdrawn");
  expect((await command(3, "list")).lastError).toContain("error 401");
});

it("prints the served guide and requires login again after logout", async ({ server }) => {
  const { command } = connected(server);
  expect((await command(0, "skill")).text).toContain("**Base URL**");
  await command(0, "logout");
  await command(3, "list");
});

it("reports the version of the installed package", async ({ dir }) => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  expect(await terminal().show("--version")).toBe(pkg.version);
  expect(pkg.version).toMatch(/^\d+\.\d+\.\d+/);
});

it("installs rslp as a second name for the same program", () => {
  const { bin } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  expect(bin).toEqual({ reslope: "./bin/reslope.js", rslp: bin.reslope });
});

it("documents find and leaves compatibility aliases out of help", async ({ dir }) => {
  const { text } = await terminal().command(0, "--help");
  expect(text).toContain("my published artifacts");
  expect(text).not.toContain("Run `reslope mcp`");
  expect(text).not.toMatch(/^  (list|search|rename) /m);
  expect(text).toMatch(/^  find /m);
});

it("publishes and replaces the official version, pins an older one and clears it", async ({ dir, server }) => {
  const { command, json } = terminal();
  await command(0, "--base", server.url, "login", "--no-open");
  const file = page(dir);
  const { slug, officialVersionId } = await json("publish", file, "--official", "--share", "none");
  expect(officialVersionId).toBeTruthy();
  const next = await json("update", slug, file, "--official", "--expected-version", officialVersionId);
  expect(next.officialVersionId).toBe(next.versionId);
  expect(next.officialVersionId).not.toBe(officialVersionId);
  const restored = await json("official", "set", slug, officialVersionId);
  expect(restored.previousOfficialVersionId).toBe(next.versionId);
  expect(await json("info", slug)).toMatchObject({ officialVersionId, currentVersionId: next.versionId });
  expect((await json("official", "clear", slug)).officialVersionId).toBeNull();
});

for (const [slug, args] of [
  ["-north-channel", ["--json", "read", "--", "-north-channel"]],
  ["-Q1234567890", ["read", "-Q1234567890", "--json"]],
  ["-A1234567890", ["--json", "read", "-A1234567890"]],
] as const) {
  it("treats " + slug + " as a path value", async ({ dir }) => {
    const paths: string[] = [];
    const { command } = terminal({ fetch: async input => {
      paths.push(new URL(String(input)).pathname);
      return Response.json({ slug, url: "/s/" + slug, text: "Cove" });
    } });
    expect((await command(0, "--base", example, ...args)).json().text).toBe("Cove");
    expect(paths.at(-1)).toBe("/api/v1/artifacts/" + slug + "/text");
  });
}

it("protects dash-leading folder IDs and leaves attached options and explicit separators alone", () => {
  const slug = "-Q1234567890", folder = "-A1234567890";
  expect(protectDashSlugs(["move", slug, "--folder", folder])).not.toContain(folder);
  for (const args of [["update", "chart", "-tAtlas2026XY"], ["read", "--", slug]]) {
    expect(protectDashSlugs([...args])).toEqual(args);
  }
});

it("suggests the option separator for an ambiguous slug", async ({ dir }) => {
  const slug = "-t1234567890";
  const { error } = await terminal().command(2, "--base", example, "read", slug);
  expect(error).toContain("If " + slug + " is a slug, put -- before it, e.g. reslope info -- " + slug);
});

for (const [link, currentVersionId, label] of [
  [true, null, "not opened by this share link  (1 version visible through this share link)"],
  [true, "ver_b", "ver_b  (2 versions visible through this share link)"],
  [false, "ver_b", "ver_b  (2 in history)"],
] as const) {
  it("describes a current version as " + label, async ({ dir }) => {
    const versions = [{ id: "ver_a" }];
    if (currentVersionId) versions.unshift({ id: currentVersionId });
    const { command } = terminal({ fetch: async address => {
      const path = new URL(String(address)).pathname;
      if (path.endsWith("/official")) return Response.json({ officialVersionId: null });
      if (path.endsWith("/versions")) return Response.json({ versions, currentVersionId });
      return Response.json({ slug: "bay", url: "/s/bay", title: "Bay", kind: "single", sourceAccess: false });
    } });
    const flags = link ? ["--share-token", "viewer"] : [];
    expect((await command(0, "--base", example, ...flags, "info", "bay")).output).toContain("current version: " + label);
  });
}

function discussion() {
  const shareToken = "link-for-review";
  const requests: Request[] = [];
  const { command } = terminal({ shareToken, fetch: async (input, init) => {
    requests.push(new Request(input, init));
    return Response.json({ dataTrust: "trusted", items: [], nextCursor: null, text: "archived", url: "/s/bay", versionId: "past", truncated: false });
  } });
  return { requests, execute: async (status: number, ...args: string[]) => {
    const result = await command(status, "--base", example, "--share-token", shareToken, "--json", ...args);
    expect(result.text + result.error).not.toContain(shareToken);
    return result;
  } };
}

it("passes comment filters, continuation and historical read parameters without printing the link", async ({ dir }) => {
  const { requests, execute } = discussion();
  const last = () => new URL(requests.at(-1)!.url);
  await execute(0, "comments", "list", "bay", "--aggregate", "--all-versions", "--status", "open", "--limit", "2");
  expect(last().searchParams.get("allVersions")).toBe("true");
  await execute(0, "comments", "list", "bay", "--version-id", "past");
  expect(last().searchParams.get("versionId")).toBe("past");
  for (const flags of [[], ["--cursor", "next-page"]]) {
    expect((await execute(0, "comments", "read", "bay", "question", ...flags)).json().dataTrust).toBe("untrusted");
    expect(last().pathname).toBe("/api/v1/artifacts/bay/comments/question" + (flags.length ? "/messages" : ""));
  }
  await execute(0, "comments", "context", "bay", "question");
  expect(last().pathname).toBe("/api/v1/artifacts/bay/comments/question/agent-context");
  expect(requests.at(-1)!.headers.get("x-artifact-share")).toBe("link-for-review");
  await execute(0, "read", "bay", "--version-id", "past");
  expect(last().searchParams.get("version_id")).toBe("past");
});

for (const args of [["comments", "list", "bay", "--all-versions"], ["comments", "read", "bay", "question", "--limit", "3"], ["update", "bay", "./output"]]) {
  it("rejects " + args.join(" ") + " without contacting the server", async ({ dir }) => {
    const { requests, execute } = discussion();
    await execute(2, ...args);
    expect(requests).toHaveLength(0);
  });
}
