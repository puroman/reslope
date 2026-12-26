import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { expect, vi } from "vitest";
import { administrator, controls, nasty } from "./administrator.js";
import type { FakeServer } from "./fake-server.js";
import { it } from "./workspace.js";

/** Runs once a new file is there, before anything is in it. */
let created: ((file: string) => void) | undefined;
vi.mock("node:fs/promises", async original => {
  const fs = await original<typeof import("node:fs/promises")>();
  const announce = <T>(file: unknown, result: T) => { created?.(String(file)); return result; };
  return { ...fs, open: async (...args: Parameters<typeof fs.open>) => announce(args[0], await fs.open(...args)),
    writeFile: async (...args: Parameters<typeof fs.writeFile>) => { await fs.writeFile(...args); if (args[1] === "") announce(args[0], undefined); } };
});
const OWNER = "owner@example.com", BO = "bo@example.com";
type Options = NonNullable<Parameters<typeof administrator>[1]>;
/** An artifact of `owner` with two versions, and commands as one person. */
async function setup(server: FakeServer, data: { documents: number; collections: number; copyOff?: boolean } | undefined = { documents: 3, collections: 2 }) {
  const { state } = server, token = state.token(OWNER), other = state.token(BO), id = (email: string) => "account_" + email;
  const edition = (id: string, text: string) => ({ id, source: "upload", createdAt: 1, files: { "index.html": new TextEncoder().encode(text) } });
  state.sites.set("tide", { slug: "tide", title: "Tide", kind: "single", owner: id(OWNER), visibility: "private", officialRevision: 0, officialVersionId: null, data,
    versions: [edition("ver_old", "old"), edition("ver_new", "new")] });
  const as = (token: string, group: string, options: Options = {}) => administrator(server, { ...options, token }, group);
  const page = state.sites.get("tide")!, sent = () => state.requests.filter(row => row.method !== "GET").map(row => `${row.method} ${row.path.split("/").slice(5).join("/")}`);
  return { state, page, sent, id, token, other, as, me: (group: string, options?: Options) => as(token, group, options), copies: () => [...state.sites.values()].filter(row => row.slug !== "tide") };
}
const lose = (path: string, method = "POST"): Options => ({ after: (sent, url) => { if (sent === method && url.pathname.endsWith(path)) throw new Error("socket hang up"); } });
const reply = (path: string, method: string, response: () => Response): Options => ({ intercept: (sent, url) => { if (sent === method && url.pathname.endsWith(path)) return response(); } });

it("fork copies the current version without data, or the version that was named", async ({ server }) => {
  const { me, copies } = await setup(server);
  expect(await me("fork")("tide", "--json")).toMatchObject({ code: 0, value: { slug: copies()[0].slug } });
  expect(copies()[0]).toMatchObject({ data: undefined, versions: [{ files: { "index.html": new TextEncoder().encode("new") } }] });
  expect((await me("fork")("tide", "--version-id", "ver_old")).code).toBe(0);
  expect(strFromU8(copies()[1].versions[0].files["index.html"])).toBe("old");
  expect(await me("fork")("tide", "--version-id", "ver_none", "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "not_found" } });
  expect(copies()).toHaveLength(2);
});

it("fork --with-data copies the data, and says how much and what stays behind", async ({ server }) => {
  const { me, copies } = await setup(server), { code, value } = await me("fork")("tide", "--with-data", "--json");
  expect({ code, value }).toMatchObject({ code: 0, value: { slug: copies()[0].slug, data: { state: "ready", documents: 3, collections: 2 }, notCopied: expect.stringContaining("belong to one person") } });
  expect(copies()[0].data).toEqual({ documents: 3, collections: 2 });
  expect((await me("fork")("tide", "--with-data")).out).toMatch(/^Copied tide: http[^]*Counted just before the copy: documents: 3, collections: 2[^]*Not copied: values that belong to one person/);
});

it("fork --with-data copies nothing when the data cannot come along", async ({ server }) => {
  const { me, page, sent, copies } = await setup(server, { documents: 3, collections: 2, copyOff: true });
  expect(await me("fork")("tide", "--with-data", "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "data_copy_disabled", message: expect.stringMatching(/^Nothing was copied\. The owner has turned off/) } });
  // Without documents that this person can copy, the server still says that it is ready.
  for (const data of [undefined, { documents: 0, collections: 0 }]) {
    page.data = data;
    expect(await me("fork")("tide", "--with-data", "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "no_shared_data", message: expect.stringMatching(/^Nothing was copied\. It has no shared data/) } });
    expect(await me("fork")("tide", "--check", "--json")).toMatchObject({ code: 0, value: { canCopyData: false } });
  }
  expect(sent()).toEqual([]);
  // Turned off, full or broken between the look and the copy.
  page.data = { documents: 1, collections: 1 };
  for (const [status, code, error] of [[403, "data_copy_disabled", "The owner has turned off copying data for this site."], [413, "quota_exceeded", "Too large"], [409, "source_changed", "The site changed"]] as const) {
    const result = await me("fork", reply("/fork", "POST", () => Response.json({ error, code }, { status })))("tide", "--with-data", "--json");
    expect(result).toMatchObject({ code: status === 409 ? 4 : 1, value: undefined, error: { code, message: expect.stringMatching(/^Nothing was copied\. /) } });
    expect(result.error.message).not.toMatch(/\bsite\b/);
  }
  expect(copies()).toEqual([]);
});

it("fork does not trust a server that does not say whether it can copy data or a version", async ({ server }) => {
  const { me, sent } = await setup(server);
  for (const answer of [() => Response.json({}), () => Response.json({ data: { state: "ready" } }), () => new Response("<html>", { status: 404 }), () => Response.json({ error: "Method not allowed" }, { status: 405 })])
    for (const flags of [["--with-data"], ["--version-id", "ver_old"]])
      expect(await me("fork", reply("/fork", "GET", answer))("tide", ...flags, "--json")).toMatchObject({ code: 1, value: undefined });
  expect(sent()).toEqual([]);
});

it("fork after a lost or strange answer never says done, and names a command that only looks", async ({ server }) => {
  const { me, copies } = await setup(server);
  const strange = [() => Response.json({}), () => Response.json({ ok: true }), () => Response.json({ ok: false, ownerId: "user_1" }), () => new Response("", { status: 502 }), () => new Response("<html>", { status: 504 })];
  for (const options of [lose("/fork"), ...strange.map(answer => reply("/fork", "POST", answer))]) for (const flags of [[], ["--with-data"]]) {
    const { code, value, error } = await me("fork", options)("tide", ...flags, "--json");
    expect({ code, value, error }).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringContaining("may be one"), next: expect.stringMatching(/ find$/) } });
    expect(error.message).not.toMatch(/rerun|resume|try again/i);
  }
  expect(copies()).toHaveLength(2);
});

it("fork --check only looks, and tells the owner whether others may", async ({ server }) => {
  const { me, as, other, page, sent } = await setup(server);
  expect((await me("fork")("tide", "--check", "--version-id", "ver_old", "--json")).value).toEqual({ slug: "tide", versionId: "ver_old", canCopyData: true, state: "ready", documents: 3, collections: 2, othersMayCopy: true });
  expect((await me("fork")("tide", "--check")).out).toMatch(/can be copied \(documents: 3, collections: 2\)[^]*You allow others/);
  page.visibility = "public";
  page.data!.copyOff = true;
  expect((await as(other, "fork")("tide", "--check", "--json")).value).toEqual({ slug: "tide", canCopyData: false, state: "disabled" });
  expect((await me("fork")("tide", "--check")).out).toMatch(/turned off[^]*You do not allow anybody/);
  expect(await me("fork")("tide", "--check", "--with-data", "--json")).toMatchObject({ code: 2, value: undefined });
  expect(sent()).toEqual([]);
});

it("set --data-copy saves it for one artifact, and stands alone", async ({ server }) => {
  const { me, as, other, page, sent } = await setup(server);
  expect(await me("set")("tide", "--data-copy", "off", "--json")).toMatchObject({ code: 0, value: { slug: "tide", dataCopy: false, means: expect.stringContaining("not even you") } });
  expect(page.data!.copyOff).toBe(true);
  expect((await me("set")("tide", "--data-copy", "on")).out).toMatch(/^Copying the data: on\. Whoever can open the artifact can copy the shared data they can read/);
  expect(await as(other, "set")("tide", "--data-copy", "off", "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "forbidden", message: expect.stringContaining("Only the owner") } });
  const before = sent().length;
  for (const args of [["tide", "wind", "--data-copy", "on"], ["tide", "--data-copy", "maybe"], ["..", "--data-copy", "on"], ["tide", "--data-copy", "on", "--dry-run"],
    ...[["--title", "Ebb"], ["--description", ""], ["--tags", ""], ["--folder", "none"]].map(other => ["tide", "--data-copy", "on", ...other])])
    expect(await me("set")(...args, "--json")).toMatchObject({ code: 2, value: undefined });
  expect(sent()).toHaveLength(before);
});

it("set --data-copy without a clear answer does not say that it is saved, or that nothing was", async ({ server }) => {
  const { me } = await setup(server);
  for (const options of [lose("/fork", "PATCH"), ...[{}, { allowCopy: true }].map(body => reply("/fork", "PATCH", () => Response.json(body)))]) {
    const { code, value, error } = await me("set", options)("tide", "--data-copy", "off", "--json");
    expect({ code, value, error }).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringContaining("may have been saved"), next: expect.stringMatching(/fork --check tide$/) } });
    expect(error.message).not.toContain("Nothing was saved");
  }
});

it("export --with-data writes a new private file with the data", async ({ dir, server }) => {
  const { me, sent } = await setup(server), file = join(dir, "tide.zip");
  expect(await me("export")("tide", "--with-data", "--version-id", "ver_old", "--out", file, "--json")).toMatchObject({ code: 0, value: { slug: "tide", versionId: "ver_old", file, withData: true } });
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(Object.keys(unzipSync(readFileSync(file))).sort()).toEqual([".artifact-data/snapshot.sqlite", "index.html"]);
  writeFileSync(file, "mine");
  expect(await me("export")("tide", "--with-data", "--out", file, "--json")).toMatchObject({ code: 2, value: undefined, error: { message: expect.stringContaining("exists already") } });
  expect(readFileSync(file, "utf8")).toBe("mine");
  expect(await me("export")("tide", "--with-data", "--manifest", "--json")).toMatchObject({ code: 2, value: undefined });
  expect(sent()).toEqual([]);
});

it("export --with-data writes nothing when the data is not in the answer", async ({ dir, server }) => {
  const { me, as, other, page } = await setup(server), file = join(dir, "tide.zip"), plain = join(dir, "plain.zip");
  await me("export")("tide", "--out", plain);
  for (const body of [readFileSync(plain), "<html>", "{}"])
    expect(await me("export", reply("/export", "GET", () => new Response(body)))("tide", "--with-data", "--out", file, "--json")).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringMatching(/^Nothing was written/) } });
  page.visibility = "public";
  expect(await as(other, "export")("tide", "--with-data", "--out", file, "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "not_granted" } });
  expect(existsSync(file)).toBe(false);
});

it("export --with-data writes only into the file that it made", async ({ dir, server }) => {
  const { me } = await setup(server), file = join(dir, "tide.zip");
  // Somebody puts another file, open to everybody, in its place.
  created = path => { if (path !== file) return; renameSync(file, file + ".moved"); writeFileSync(file, "theirs", { mode: 0o644 }); };
  try { await me("export")("tide", "--with-data", "--out", file); }
  finally { created = undefined; }
  expect(readFileSync(file, "utf8")).toBe("theirs");
  expect(statSync(file + ".moved").mode & 0o777).toBe(0o600);
});

it("export --with-data writes nothing when the zip cannot be read to its end", async ({ dir, server }) => {
  const { me } = await setup(server), file = join(dir, "tide.zip");
  // A zip64 archive whose second entry lacks the size it refers to. The data comes first.
  const zip = Buffer.from(zipSync({ ".artifact-data/snapshot.sqlite": strToU8("SQLite"), "index.html": strToU8("new") })), end = zip.length - 22, start = zip.readUInt32LE(end + 16);
  zip.writeUInt32LE(0xffffffff, zip.lastIndexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 20);
  const record = Buffer.alloc(56), locator = Buffer.alloc(20);
  record.writeUInt32LE(0x06064b50, 0); record.writeUInt32LE(2, 32); record.writeUInt32LE(start, 48);
  locator.writeUInt32LE(0x07064b50, 0); locator.writeUInt32LE(end, 8);
  const broken = Buffer.concat([zip.subarray(0, end), record, locator, zip.subarray(end)]);
  expect(await me("export", reply("/export", "GET", () => new Response(broken)))("tide", "--with-data", "--out", file, "--json")).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringMatching(/^Nothing was written/) } });
  expect(existsSync(file)).toBe(false);
});

it("transfer asks first, says what happens, and gives the artifact to the new owner", async ({ server }) => {
  const { me, page, id, sent } = await setup(server), questions: string[] = [];
  const ask = (reply: string) => ({ ask: async (question: string) => { questions.push(question); return reply; } });
  expect((await me("transfer", ask("no"))("tide", "--to", BO)).code).toBe(1);
  expect(sent()).toEqual([]);
  const { code, out } = await me("transfer", ask("yes"))("tide", "--to", BO);
  expect(code).toBe(0);
  expect(page.owner).toBe(id(BO));
  expect(questions[1]).toBe(questions[0]);
  for (const text of [`Hand over "Tide" (tide) to ${BO}?`, "You are not the owner any more", "Its main link stays as it is: private", "you cannot open it any more", "Separate links", "Folders and pins", "Google Docs and Linear stop", "Only the new owner can return it"])
    expect(questions[0]).toContain(text);
  expect(out).toMatch(/^Handed over "Tide" \(tide\) to bo@example\.com\n/);
});

it("transfer stops without a yes where nobody can answer, and sends nothing with --dry-run", async ({ server }) => {
  const { me, page, id, state, sent } = await setup(server);
  expect(await me("transfer")("tide", "--to", BO)).toMatchObject({ code: 2 });
  expect(await me("transfer", { ask: async () => "yes" })("tide", "--to", BO, "--json")).toMatchObject({ code: 2, error: { message: expect.stringContaining("--yes") } });
  expect(state.requests).toEqual([]);
  expect(await me("transfer")("tide", "--to", BO, "--dry-run", "--json")).toMatchObject({ code: 0, value: { slug: "tide", owner: BO, changed: true, dryRun: true, notChecked: expect.stringContaining("member of the workspace") } });
  expect((await me("transfer")("tide", "--to", BO, "--dry-run")).out).toMatch(/^Nothing was sent[^]*Not checked/);
  expect(sent()).toEqual([]);
  expect(await me("transfer")("tide", "--to", BO, "--yes", "--json")).toMatchObject({ code: 0, value: { slug: "tide", owner: BO, ownerId: id(BO), changed: true } });
  expect(page.owner).toBe(id(BO));
});

it("transfer says that a main link closes when it follows a folder or library of the old owner", async ({ server }) => {
  const { me, state } = await setup(server), policy = { audience: "tenant", comments: true };
  const effects = async () => (await me("transfer")("tide", "--to", BO, "--dry-run", "--json")).value;
  state.followed.set("tide", { ...policy, source: "" });
  expect(await effects()).toMatchObject({ mainLinkCloses: true, effects: expect.arrayContaining(["Its main link follows your whole library, so it closes: it becomes private.", expect.stringContaining("you cannot open it any more")]) });
  for (const source of ["manual", "default"]) {
    state.followed.set("tide", { ...policy, source });
    const { mainLinkCloses, effects: lines } = await effects();
    expect(mainLinkCloses).toBe(false);
    expect(lines.join("\n")).toContain("stays as it is: members of the workspace, comments on");
    expect(lines.join("\n")).not.toContain("you cannot open it any more");
  }
});

it("transfer sends nothing to the present owner, and refuses who may not and what is no identifier or address", async ({ server }) => {
  const { me, as, other, page, state, sent } = await setup(server);
  expect(await me("transfer")("tide", "--to", OWNER.toUpperCase(), "--yes", "--json")).toMatchObject({ code: 0, value: { slug: "tide", changed: false } });
  page.visibility = "public";
  for (const flag of ["--yes", "--dry-run"]) expect(await as(other, "transfer")("tide", "--to", BO, flag, "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "forbidden", message: expect.stringContaining("Only its owner can") } });
  state.requests.length = 0;
  for (const args of [["..", "--to", BO], ["", "--to", BO], [" . ", "--to", BO], ["tide", "--to", "bo"], ["tide", "--to", ""], ["tide"]]) expect(await me("transfer")(...args, "--yes", "--json")).toMatchObject({ code: 2, value: undefined });
  for (const group of ["fork", "export"]) for (const args of [[".."], [""], ["tide", "--version-id", ""], ["tide", "--version-id", ".."]]) expect(await me(group)(...args, "--json")).toMatchObject({ code: 2, value: undefined });
  expect(sent()).toEqual([]);
  expect(state.requests).toEqual([]);
});

it("transfer is only for the owner, signed in as a person", async ({ server }) => {
  const { as, other, page, state, sent } = await setup(server);
  for (const flag of ["--yes", "--dry-run"])
    expect(await as(state.operatorToken, "transfer")("tide", "--to", OWNER, flag, "--json")).toMatchObject({ code: 2, value: undefined, error: { code: "usage", message: expect.stringContaining("reslope admin artifacts set-owner SLUG EMAIL") } });
  // Somebody whom the server lets manage it, but who does not own it.
  page.visibility = "public";
  const manager = reply("/tide", "GET", () => Response.json({ title: "Tide", permissions: { canDelete: true } }));
  for (const flag of ["--yes", "--dry-run"])
    expect(await as(other, "transfer", manager)("tide", "--to", OWNER, flag, "--json")).toMatchObject({ code: 1, value: undefined, error: { code: "forbidden", message: expect.stringContaining("Only its owner can") } });
  expect(sent()).toEqual([]);
});

it("transfer passes on why the server refuses", async ({ server }) => {
  const { me, page, state, id } = await setup(server), to = async (email: string) => (await me("transfer")("tide", "--to", email, "--yes", "--json"));
  expect(await to("nobody@example.com")).toMatchObject({ code: 1, value: undefined, error: { code: "user_not_found", message: expect.stringMatching(/^Nothing was handed over\. .*No user with this email/) } });
  state.outsiders.add(BO);
  expect(await to(BO)).toMatchObject({ code: 1, value: undefined, error: { code: "forbidden", message: expect.stringMatching(/^Nothing was handed over\. .*active member of this workspace$/) } });
  expect(page.owner).toBe(id(OWNER));
  page.owner = null;
  expect(await to(BO)).toMatchObject({ code: 1, value: undefined, error: { code: "forbidden", message: expect.stringContaining("has to be added to an account first") } });
});

it("transfer after a lost or strange answer never says done, and names a command that only looks", async ({ server }) => {
  const { me, page, id } = await setup(server);
  const strange = [() => Response.json({}), () => Response.json({ ok: true }), () => Response.json({ ok: false, ownerId: "user_1" }), () => new Response("", { status: 502 }), () => new Response("<html>", { status: 200 })];
  for (const options of [...strange.map(answer => reply("/ownership", "POST", answer)), lose("/ownership")]) {
    const { code, value, error } = await me("transfer", options)("tide", "--to", BO, "--yes", "--json");
    expect({ code, value, error }).toMatchObject({ code: 1, value: undefined, error: { message: expect.stringContaining("may have a new owner"), next: expect.stringMatching(/access show tide$/) } });
    expect(error.message).not.toMatch(/rerun|resume/i);
  }
  expect(page.owner).toBe(id(BO));
});

it("prints names from the server on one line, and never the words site, tenant or scope", async ({ server }) => {
  const { me, page } = await setup(server);
  page.title = nasty;
  const lines = [(await me("transfer")("tide", "--to", BO, "--dry-run")).out, (await me("fork")("tide", "--with-data")).out, (await me("fork")("tide", "--check")).out];
  for (const group of ["fork", "transfer"]) lines.push((await me(group)("--help")).out.replace(/reslope.*\n/, ""));
  for (const text of lines) { expect(text).not.toMatch(controls); expect(text).not.toMatch(/\b(site|tenant|scope)s?\b/i); }
});
