import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";
import { signedIn } from "../src/accounts.js";
import { run } from "../src/cli.js";
import { ReslopeClient } from "../src/client.js";
import { it } from "./workspace.js";
import type { FakeServer } from "./fake-server.js";

type Intercept = (method: string, path: string, body: string) => Response | void | Promise<Response | void>;
/** Runs one command. `intercept` sees each call before the server does, and can answer it. */
async function cli(args: string[], intercept?: Intercept) {
  const out: string[] = [], err: string[] = [];
  const send = (async (input: string, init: RequestInit) =>
    await intercept?.(init.method!, new URL(input).pathname, String(init.body ?? "")) ?? fetch(input, init)) as typeof fetch;
  const code = await run(args, { out: line => out.push(line), err: line => err.push(line), stdin: async () => "" },
    (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: send, sleep: async () => {} }));
  const json = args.includes("--json");
  return { code, out: out.join("\n"), err: err.join("\n"), value: json && out.length ? JSON.parse(out.join("\n")) : undefined,
    error: json && code ? JSON.parse(err.at(-1)!).error : undefined };
}
/** An artifact with one link, and the commands that act on that link. */
async function linked(server: FakeServer, fields: Partial<Parameters<ReslopeClient["createShare"]>[1]> = {}) {
  const token = server.token("ann@example.com"), client = new ReslopeClient({ baseUrl: server.url, token });
  const { slug, versionId } = await client.createPaste("<html><body>Tide</body></html>");
  const { url } = await client.createShare(slug, { policy: "login", label: "Board", ...fields });
  const name = await signedIn(server.url, token, { email: "ann@example.com" }), link = server.state.shares[0];
  server.state.requests.length = 0;
  const update = (args: string[], intercept?: Intercept) => cli(["access", "links", "update", slug, link.id, ...args], intercept);
  return { slug, name, url, link, versionId: versionId!, update, json: (args: string[], intercept?: Intercept) => update([...args, "--json"], intercept) };
}
const writes = (server: FakeServer) => server.state.requests.filter(request => request.method !== "GET").map(({ method, path }) => method + " " + path.split("/").slice(5).join("/"));
const invited = (email: string, pending = true) => ({ userId: pending ? null : "account_" + email, email, displayName: null, pending });
const DAY = 86_400_000;

it("lists links without their secret address, unless asked", async ({ server }) => {
  const { slug, link, url, versionId } = await linked(server, { policy: "people", mode: "comment" });
  link.grants = [invited("bo@example.com", false), invited("cy@example.com")];
  const plain = await cli(["access", "links", "list", slug]);
  expect(plain).toMatchObject({ code: 0, err: "", out: [link.id, "Board", "people", "comment", "newest version", "never expires", "bo@example.com, cy@example.com (pending)"].join("\t") });
  const { value, out } = await cli(["access", "links", "list", slug, "--json"]);
  expect(value).toEqual({ slug, links: [{ id: link.id, label: "Board", policy: "people", mode: "comment", versionId: null, expiresAt: null,
    status: "live", hasPasscode: false, createdAt: link.createdAt, people: link.grants }] });
  for (const text of [plain.out, out]) expect(text).not.toContain(link.token);

  expect((await cli(["access", "links", "list", slug, "--show-urls"])).out).toContain(url);
  expect((await cli(["access", "links", "list", slug, "--show-urls", "--json"])).value.links[0].url).toBe(url);

  Object.assign(link, { label: "Bo\u001b[31m\nard", policy: "passcode", passcode: "SECRET", versionId, expiresAt: Date.UTC(2020, 0, 1) });
  expect((await cli(["access", "links", "list", slug])).out).toBe([link.id, "Bo [31m ard", "passcode", "comment", "version " + versionId, "expired 2020-01-01T00:00:00.000Z"].join("\t"));
  server.state.shares.length = 0;
  expect((await cli(["access", "links", "list", slug])).out).toBe("No independent links.");
});

it("info --shares --json keeps its fields but not the secret address", async ({ server }) => {
  const { slug, link } = await linked(server);
  const { value, out } = await cli(["info", slug, "--shares", "--json"]);
  expect(value.shares).toEqual([expect.objectContaining({ id: link.id, policy: "login", label: "Board", grants: [], revision: 0 })]);
  expect(value.shares[0]).not.toHaveProperty("url");
  expect(out).not.toContain(link.token);
});

it("changes only what is named, in one request with the revision it read", async ({ server }) => {
  const { slug, link, versionId, json } = await linked(server);
  link.revision = 7;
  const sent: unknown[] = [], see: Intercept = (method, _, body) => { if (method === "PATCH") sent.push(JSON.parse(body)); };
  const { code, value } = await json(["--label", "Investors"], see);
  expect({ code, value }).toMatchObject({ code: 0, value: { slug, changed: true, link: { id: link.id, label: "Investors", policy: "login" }, before: { label: "Board" }, moreAccess: [] } });
  expect(sent).toEqual([{ label: "Investors", expectedRevision: 7 }]);
  await json(["--policy", "public", "--mode", "comment", "--expires", "30", "--version-id", versionId], see);
  expect(sent[1]).toEqual({ policy: "public", mode: "comment", expiresInDays: 30, versionId, expectedRevision: 8 });
  await json(["--label", "", "--expires", "never", "--version-id", "latest"], see);
  expect(sent[2]).toEqual({ label: null, expiresInDays: null, versionId: null, expectedRevision: 9 });
  expect(link).toMatchObject({ label: null, policy: "public", mode: "comment", versionId: null, expiresAt: null });
  expect(writes(server)).toEqual(Array(3).fill("PATCH shares/" + link.id));
});

it("sends nothing when everything is already so", async ({ server }) => {
  const { link, update, json } = await linked(server, { policy: "people" });
  link.grants = [invited("bo@example.com")];
  const same = ["--label", "Board", "--policy", "people", "--mode", "view", "--expires", "never", "--version-id", "latest", "--add", "Bo@Example.com", "--remove", "cy@example.com"];
  const { code, value } = await json(same);
  expect(code).toBe(0);
  expect(value).toMatchObject({ changed: false, link: { people: [{ email: "bo@example.com" }] } });
  expect(value).not.toHaveProperty("before");
  expect((await update(same)).out).toMatch(/^Nothing changed: /);
  expect(writes(server)).toEqual([]);
});

it("says what lets more people in or lets them do more", async ({ server }) => {
  const { link, versionId, json, update } = await linked(server, { policy: "people" });
  const base = { ...link };
  const more = async (state: object, ...args: string[]) => {
    Object.assign(link, base, { grants: [] }, state);
    return (await json([...args, "--dry-run"])).value.moreAccess.join(" ");
  };
  expect(await more({}, "--policy", "login")).toMatch(/account on this server/);
  expect(await more({}, "--policy", "public")).toMatch(/without signing in/);
  expect(await more({}, "--policy", "passcode", "--show-passcode")).toMatch(/passcode can open it, without an account/);
  expect(await more({}, "--mode", "comment")).toMatch(/can comment/);
  expect(await more({}, "--mode", "edit")).toMatch(/can edit/);
  // The server shows the discussion to everybody the link admits, also without an account.
  for (const mode of ["comment", "edit"]) expect(await more({ policy: "public" }, "--mode", mode)).toMatch(/Everyone who can open it can read its comments/);
  expect(await more({ mode: "comment" }, "--mode", "edit")).not.toMatch(/read its comments/);
  expect(await more({ versionId }, "--version-id", "latest")).toMatch(/newest version/);
  expect(await more({ expiresAt: Date.now() + DAY }, "--expires", "7")).toMatch(/longer/);
  expect(await more({ expiresAt: Date.now() + DAY }, "--expires", "never")).toMatch(/longer/);
  expect(await more({ expiresAt: Date.now() - DAY }, "--expires", "7")).toMatch(/works again/);
  // A link without a version opens the newest and the official one, so any other is new to its visitors.
  expect(await more({}, "--version-id", versionId)).toContain(`version ${versionId}, also when that is an older one`);
  expect(await more({}, "--add", "bo@example.com")).toMatch(/when they are signed in: bo@example\.com/);
  // People who were named before the link had another policy get in again.
  expect(await more({ policy: "login", grants: [invited("cy@example.com")] }, "--policy", "people")).toMatch(/cy@example\.com/);
  // What takes access away, or gives none, does not count.
  expect(await more({ policy: "public" }, "--policy", "login")).toBe("");
  expect(await more({ policy: "login" }, "--policy", "people")).toBe("");
  expect(await more({ mode: "edit" }, "--mode", "view")).toBe("");
  expect(await more({}, "--expires", "7")).toBe("");
  expect(await more({ grants: [invited("bo@example.com")] }, "--remove", "bo@example.com", "--label", "Two")).toBe("");
  expect(await more({ expiresAt: Date.now() - DAY }, "--mode", "comment")).toBe("");
  Object.assign(link, base);
  expect((await update(["--mode", "comment"])).out).toMatch(/^Before: .*\tview\t.*\nNow: .*\tcomment\t.*\nMore access: .*can read its comments\.\nMore access: .*can comment/);
});

it("previews a change without sending it", async ({ server, dir }) => {
  const { slug, link, name, json, update } = await linked(server, { policy: "passcode" }), file = join(dir, "code.txt");
  const { code, value } = await json(["--new-passcode", "--out", file, "--expires", "7", "--dry-run"]);
  expect({ code, value }).toMatchObject({ code: 0, value: { changed: true, dryRun: true, before: { expiresAt: null }, link: { hasPasscode: true } } });
  expect(value.link.expiresAt).toBeGreaterThan(Date.now() + 6 * DAY);
  expect(value).not.toHaveProperty("passcode");
  expect(existsSync(file)).toBe(false);
  expect((await update(["--policy", "people", "--add", "bo@example.com", "--dry-run"])).out).toMatch(/^Nothing was changed\.\nBefore: .*passcode.*\nIt would be: .*people.*bo@example\.com\nMore access: .*bo@example\.com/);
  expect(await json(["--version-id", "ver_other", "--dry-run"])).toMatchObject({ code: 1, value: undefined, error: { code: "not_found", next: `reslope --account=${name} versions list ${slug}` } });
  expect(writes(server)).toEqual([]);
  expect(link).toMatchObject({ policy: "passcode", passcode: "123456", revision: 0 });
});

it("exits 4 when somebody else changed the link meanwhile, and saves nothing", async ({ server, dir }) => {
  const { slug, name, link, json } = await linked(server, { policy: "passcode" }), file = join(dir, "code.txt");
  const meanwhile: Intercept = method => { if (method === "PATCH") link.revision++; };
  const { code, value, error } = await json(["--policy", "people", "--add", "bo@example.com"], meanwhile);
  expect({ code, value }).toEqual({ code: 4, value: undefined });
  expect(error).toMatchObject({ code: "share_revision_conflict", next: `reslope --account=${name} access links list ${slug}` });
  expect(link).toMatchObject({ policy: "passcode", grants: [] });
  expect(await json(["--new-passcode", "--out", file], meanwhile)).toMatchObject({ code: 4 });
  expect(existsSync(file)).toBe(false);
});

it("saves people together with the other changes, and a person without an account is pending", async ({ server }) => {
  const { link, json, update } = await linked(server, { policy: "people" });
  server.token("bo@example.com");
  link.grants = [invited("di@example.com")];
  const sent: unknown[] = [], see: Intercept = (method, _, body) => { if (method === "PATCH") sent.push(JSON.parse(body)); };
  const { code, value } = await json(["--mode", "comment", "--add", "bo@example.com", "cy@example.com", "--add", "cy@example.com", "--remove", "di@example.com"], see);
  expect(code).toBe(0);
  expect(value).toMatchObject({ changed: true, before: { people: [{ email: "di@example.com" }] }, link: { mode: "comment", people: [invited("bo@example.com", false), invited("cy@example.com")] } });
  expect(sent).toEqual([{ mode: "comment", grants: [{ email: "bo@example.com" }, { email: "cy@example.com" }], expectedRevision: 0 }]);
  expect(writes(server)).toEqual(["PATCH shares/" + link.id]);
  expect((await update(["--remove", "bo@example.com"])).out).toMatch(/\nNow: .*\tcy@example\.com \(pending\)$/);
  expect((await json(["--remove", "bo@example.com"])).value.changed).toBe(false);
});

it("keeps everybody who is not named, and removes people without a verified address by user ID", async ({ server }) => {
  const { slug, link, json } = await linked(server, { policy: "people" });
  const unverified = { userId: "usr_1", email: null, displayName: "Di", pending: false }, pending = invited("cy@example.com");
  link.grants = [unverified, pending];
  const sent: any[] = [], see: Intercept = (method, _, body) => { if (method === "PATCH") sent.push(JSON.parse(body).grants); };
  expect((await json(["--add", "bo@example.com"], see)).value.link.people).toEqual([unverified, pending, invited("bo@example.com")]);
  expect((await cli(["access", "links", "list", slug])).out).toContain("Di (usr_1), cy@example.com (pending)");
  expect((await json(["--remove", "usr_1"], see)).value.link.people).toEqual([pending, invited("bo@example.com")]);
  expect(sent).toEqual([[{ userId: "usr_1" }, { email: "cy@example.com" }, { email: "bo@example.com" }], [{ email: "cy@example.com" }, { email: "bo@example.com" }]]);

  // Invited by address first and by account later: the address alone would still open the link.
  link.grants = [{ ...invited("ed@example.com", false), userId: "usr_2" }, invited("ed@example.com"), pending];
  expect((await json(["--remove", "usr_2", "--add", "ed@example.com"]))).toMatchObject({ code: 2, value: undefined });
  expect((await json(["--remove", "usr_2"])).value.link.people).toEqual([pending]);
});

it("saves nothing when the server refuses, also when only people change", async ({ server }) => {
  const { slug, name, link, json } = await linked(server, { policy: "people" });
  link.grants = [invited("bo@example.com")];
  for (const args of [["--add", "cy@example.com"], ["--remove", "bo@example.com"]])
    expect(await json(args, method => { if (method === "PATCH") link.revision++; })).toMatchObject({ code: 4, value: undefined, error: { code: "share_revision_conflict", next: `reslope --account=${name} access links list ${slug}` } });
  expect(await json(["--label", "Two", "--add", "cy@example.com"], method => method === "PATCH" ? Response.json({ error: "internal error" }, { status: 500 }) : undefined)).toMatchObject({ code: 1, value: undefined });
  expect(link).toMatchObject({ label: "Board", grants: [invited("bo@example.com")] });
});

it("writes a new passcode to a private file and never shows it unasked", async ({ server, dir }) => {
  const { link, json, update } = await linked(server, { policy: "passcode" }), file = join(dir, "code.txt");
  const plain = await update(["--new-passcode", "--out", file]), code = readFileSync(file, "utf8").trim();
  expect(plain).toMatchObject({ code: 0, err: "", out: expect.stringContaining("The old passcode no longer works.\nThe new passcode is in " + file) });
  expect(code).toMatch(/^[2-9A-HJKMNP-Z]{6}$/);
  expect(link.passcode).toBe(code);
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(plain.out).not.toContain(code);

  // Never overwrites, and does not touch the link then.
  expect(await json(["--new-passcode", "--out", file])).toMatchObject({ code: 2, value: undefined, error: { message: expect.stringContaining("exists already") } });
  expect(link.passcode).toBe(code);
  const second = await json(["--new-passcode", "--out", join(dir, "two.txt")]);
  expect(second.value.passcodeFile).toBe(join(dir, "two.txt"));
  expect(second.out).not.toContain(link.passcode);

  const shown = await json(["--new-passcode", "--show-passcode"]);
  expect(shown.value.passcode).toBe(link.passcode);
  expect((await update(["--new-passcode", "--show-passcode"])).out).toContain("New passcode: " + link.passcode);
  // A link that gets the policy needs a passcode. One that has it keeps its own.
  const kept = link.passcode;
  expect((await json(["--policy", "passcode", "--show-passcode"])).value).toMatchObject({ changed: false });
  expect(link.passcode).toBe(kept);
  await json(["--policy", "login"]);
  expect(await json(["--policy", "passcode"])).toMatchObject({ code: 2, error: { message: expect.stringContaining("--out FILE") } });
  expect(link.policy).toBe("login");
  expect((await json(["--policy", "passcode", "--show-passcode"])).value.passcode).toBe(link.passcode);
});

it("keeps a passcode out of errors, and says when it may already be valid", async ({ server, dir }) => {
  const { link, json } = await linked(server, { policy: "passcode" }), file = join(dir, "code.txt");
  let sent = "";
  const answer = (status: number): Intercept => (method, _, body) => {
    if (method !== "PATCH") return;
    sent = JSON.parse(body).passcode;
    return Response.json({ error: "refused " + body }, { status });
  };
  const refused = await json(["--new-passcode", "--out", file], answer(400));
  expect(refused.code).toBe(1);
  expect(refused.err).toContain("[redacted]");
  expect(refused.err).not.toContain(sent);
  expect(existsSync(file)).toBe(false);
  const unsure = await json(["--new-passcode", "--out", file], answer(500));
  expect(unsure).toMatchObject({ code: 1, error: { message: expect.stringMatching(/did not confirm[^]*code\.txt/) } });
  expect(unsure.err).not.toContain(sent);
  expect(readFileSync(file, "utf8").trim()).toBe(sent);
  expect(link.passcode).toBe("123456");
  for (const status of [408, 307, 204]) {
    const kept = join(dir, status + ".txt"), { code, error } = await json(["--new-passcode", "--out", kept], method => method === "PATCH" ? new Response(null, { status }) : undefined);
    expect({ code, error }, String(status)).toMatchObject({ code: 1, error: { message: expect.stringContaining(status + ".txt") } });
    expect(existsSync(kept), String(status)).toBe(true);
  }
});

it("create keeps the passcode you chose out of errors", async ({ server }) => {
  const { slug } = await linked(server);
  // The last two look different inside the JSON that comes back.
  for (const json of [[], ["--json"]]) for (const passcode of ["Harbor-77", 'Har"bor77', "Harbor\\77"]) {
    const refused = await cli(["access", "links", "create", slug, "--policy", "passcode", "--passcode", passcode, ...json],
      (method, _, body) => method === "POST" ? Response.json({ error: "refused " + body }, { status: 400 }) : undefined);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("[redacted]");
    expect(refused.err + refused.out).not.toMatch(/Har|77/);
  }
});

it("refuses people the server cannot take before it creates or previews anything", async ({ server }) => {
  const { slug, link, json } = await linked(server, { policy: "people" });
  const long = (length: number) => "a".repeat(length - 5) + "@b.co", many = (count: number) => Array.from({ length: count }, (_, i) => `p${i}@example.com`);
  for (const people of [[long(255)], many(501)]) {
    expect(await cli(["access", "links", "create", slug, "--json", "--to", ...people])).toMatchObject({ code: 2, value: undefined, error: { code: "usage" } });
    expect(await json(["--dry-run", "--add", ...people])).toMatchObject({ code: 2, value: undefined, error: { code: "usage" } });
  }
  link.grants = [invited("bo@example.com")];
  expect(await json(["--dry-run", "--add", ...many(500)])).toMatchObject({ code: 2 });
  expect(writes(server)).toEqual([]);
  expect((await json(["--dry-run", "--add", long(254), ...many(498)])).value.link.people).toHaveLength(500);
});

it("refuses what cannot work before it sends anything", async ({ server }) => {
  const { link, slug, name, versionId, json } = await linked(server);
  for (const args of [[], ["--dry-run"], ["--show-passcode"], ["--out", "code.txt", "--label", "Two"], ["--expires", "14"], ["--mode", "own"], ["--policy", "none"],
    ["--add", "bo"], ["--policy", "people", "--add", "bo@example.com", "--remove", "BO@example.com"], ["--add", "bo@example.com"], ["--remove", "bo@example.com"], ["--remove", "bo@"], ["--new-passcode", "--show-passcode"],
    ["--mode", "edit", "--version-id", versionId]]) expect(await json(args), args.join(" ")).toMatchObject({ code: 2, value: undefined, error: { code: "usage" } });
  expect(await cli(["access", "links", "update", slug, "share_other", "--label", "Two", "--json"]))
    .toMatchObject({ code: 1, error: { code: "not_found", next: `reslope --account=${name} access links list ${slug}` } });
  link.revoked = true;
  expect(await json(["--label", "Two"])).toMatchObject({ code: 1, error: { code: "share_revoked" } });
  expect(writes(server)).toEqual([]);
});

it("creates a link for named people, and warns when nobody is named", async ({ server }) => {
  const { slug, name } = await linked(server);
  server.token("bo@example.com");
  const create = (...args: string[]) => cli(["access", "links", "create", slug, ...args]);
  const { code, value } = await cli(["access", "links", "create", slug, "--to", "bo@example.com", "cy@example.com", "--json"]);
  expect({ code, value }).toMatchObject({ code: 0, value: { share: { policy: "people" }, people: [invited("bo@example.com", false), invited("cy@example.com")] } });
  expect(server.state.shares[1].grants).toHaveLength(2);
  expect((await create("--policy", "people", "--to", "cy@example.com")).out).toMatch(/\/v\/\S+\nInvited: cy@example\.com \(pending\)\nPending: /);
  const empty = await create("--policy", "people");
  expect(empty).toMatchObject({ code: 0, err: `Nobody is invited yet, so nobody can open this link. Invite people with: reslope --account=${name} access links update --add=EMAIL ${slug} ${server.state.shares[3].id}` });
  expect((await create()).err).toBe("");
  expect(server.state.shares[4].policy).toBe("public");
  expect((await create("--policy", "public", "--to", "bo@example.com")).code).toBe(2);
  expect(server.state.shares).toHaveLength(5);
});

it("create exits 5 when inviting fails, and names the command that invites everybody, without the secret address in the error", async ({ server }) => {
  const { slug, name } = await linked(server);
  const { code, value, error, err } = await cli(["access", "links", "create", slug, "--to", "bo@example.com", "cy@example.com", "--json"],
    method => method === "PATCH" ? Response.json({ error: "internal error" }, { status: 500 }) : undefined);
  const { id, token } = server.state.shares[1];
  expect({ code, value }).toMatchObject({ code: 5, value: { share: { id }, people: null } });
  expect(error).toMatchObject({ code: "partly_done", message: expect.stringMatching(/did not confirm that these people are invited[^]*looks first/), next: `reslope --account=${name} access links update --add=bo@example.com --add=cy@example.com ${slug} ${id}` });
  expect((await cli([...error.next.split(" ").slice(1), "--json"])).value.link.people).toMatchObject([{ email: "bo@example.com" }, { email: "cy@example.com" }]);
  expect(err).not.toContain(token);
  const refused = await cli(["access", "links", "create", slug, "--to", "bo@example.com", "--json"], method => method === "PATCH" ? Response.json({ error: "too many people" }, { status: 400 }) : undefined);
  expect(refused).toMatchObject({ code: 5, value: { people: [] }, error: { message: expect.stringContaining("inviting people failed: too many people") } });
});

it("does not call a new or ended link certain without a clear answer, and shows where to look", async ({ server }) => {
  const { slug, name, link } = await linked(server), look = `reslope --account=${name} access links list ${slug}`;
  for (const [method, args] of [["POST", ["create", slug]], ["PATCH", ["update", slug, link.id, "--label", "Two"]], ["DELETE", ["revoke", slug, link.id]]] as const)
    for (const status of [204, 307, 408, 504]) {
      const { code, value, error } = await cli(["access", "links", ...args, "--json"], sent => sent === method ? new Response(null, { status }) : undefined);
      expect({ code, value, error }, `${method} ${status}`).toMatchObject({ code: 1, value: undefined, error: { next: look, message: expect.stringContaining("it may have been saved. Look before you repeat it: " + look) } });
      expect(error.message).not.toMatch(/rerun|resume/);
    }
});

it("passes on the refusal for somebody who does not manage the artifact", async ({ server }) => {
  const { slug, link } = await linked(server);
  await signedIn(server.url, server.token("bo@example.com"), { email: "bo@example.com" });
  for (const args of [["list", slug], ["update", slug, link.id, "--mode", "edit"], ["create", slug, "--to", "bo@example.com"]])
    expect(await cli(["access", "links", ...args])).toMatchObject({ code: 1, out: "", err: "error 403: forbidden" });
  expect(link.mode).toBe("view");
});

it("invites one account, joins by address, leaves and revokes without changing the main link", async ({ server }) => {
  const { slug } = await linked(server);
  const link = server.url + "/v/app_test";
  const writes: unknown[] = [];
  const exec = (...args: string[]) => cli(["access", "app", ...args, "--json"], (method, path, body) => {
    if (method === "GET" && path.endsWith("/shares/app_test")) return Response.json({ kind: "invitation", accountId: "player" });
    if (method === "GET" && path.endsWith("/sharing")) return Response.json({ appMember: true, viewerId: "player",
      appInvitations: [{ id: "inv", email: "friend@example.org", token: "app_test", joined: false }] });
    if (method !== "GET") {
      writes.push([method, path, JSON.parse(body)]);
      return Response.json(method === "DELETE" ? { ok: true } : path.endsWith("/join") ? { slug } : { id: "inv", url: link });
    }
  });
  expect((await exec("invite", slug, "friend@example.org")).value.url).toBe(link);
  expect((await exec("list", slug)).out).not.toContain("app_test");
  expect((await exec("join", link)).value.slug).toBe(slug);
  expect((await exec("leave", slug)).value.ok).toBe(true);
  expect((await exec("revoke", slug, "inv")).value.ok).toBe(true);
  const path = "/api/v1/artifacts/" + slug + "/app-access";
  expect(writes).toEqual([
    ["POST", path, { email: "friend@example.org" }], ["POST", "/api/v1/shares/app_test/join", { accountId: "player" }],
    ["DELETE", path, { accountId: "player" }], ["DELETE", path, { inviteId: "inv" }],
  ]);
});
