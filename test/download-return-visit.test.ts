// Who may save one file of an artifact in an app that has no token of a share link, beside who sees the page there.
import { randomUUID } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery } from "@/lib/db";
import { insertPublishToken } from "@/lib/db-accounts";
import { runNextPackageJob } from "@/lib/package-jobs";
import { publicationPolicy } from "@/lib/publication-policy";
import { getDownloads } from "@/lib/storage";
import { routes } from "../apps/api/src/http/listener";
import { bearer, member, separateAccounts, type Member } from "./fixtures/agent-account";
import { base, moveTo } from "./fixtures/oauth-app";

separateAccounts();
beforeEach(() => {
  moveTo("http://studio.example.org");
  vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", "private");
});

type Headers = Record<string, string>;
const send = (path: string, headers: Headers = {}, method = "GET", body?: unknown) =>
  routes("", new AbortController().signal).request(base() + path, { method, headers: { ...(body !== undefined && { "content-type": "application/json" }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
async function done(user: Member, method: string, path: string, body?: unknown) {
  const reply = await send(path, user.headers, method, body);
  expect(reply.status, `${method} ${path}`).toBeLessThan(300);
  return reply.json().catch(() => null);
}

const file = "data/all days.csv", missing = { error: "site not found" };
/** An uploaded folder, or the next version of one. */
async function upload(owner: Member, name: string, slug?: string): Promise<{ slug: string; versionId: string }> {
  const { versionId } = await done(owner, "POST", "/api/v1/uploads", { package: { source: "folder" }, ...(slug && { slug }) }), path = `/api/v1/uploads/${versionId}`;
  for (const [at, text] of Object.entries({ "index.html": `<a download href="data/all%20days.csv">${name}</a>`, [file]: name, ".env": "hidden" })) {
    expect((await routes("", new AbortController().signal).request(`${base()}${path}/files/${at.split("/").map(encodeURIComponent).join("/")}`, { method: "PUT", headers: owner.headers, body: text })).status).toBeLessThan(300);
  }
  await done(owner, "POST", path + "/commit?async=1", {});
  await runNextPackageJob();
  return { slug: (await done(owner, "GET", path)).result.slug, versionId };
}

/** A private folder with a link, which `reader` has written through in a browser unless `writes` is false. */
async function linked({ policy = "public", pinned = false, writes = true } = {}) {
  const owner = await member(), reader = await member(), { slug, versionId } = await upload(owner, "First"), item = `/api/v1/artifacts/${slug}`;
  const link = await done(owner, "POST", `${item}/shares`, { mode: "comment", policy, ...(pinned && { versionId }) }), shareId = link.share.id as string;
  if (writes) {
    const unlocked = policy === "passcode" ? (await send(`/api/v1/shares/${link.token}/unlock`, { origin: base() }, "POST", { passcode: link.passcode })).headers.get("set-cookie")!.split(";")[0] : "";
    const { discussion: { siteId } } = await done(owner, "GET", `${item}?view=metadata&controls=reader`);
    const said = await send(`${item}/comments`, { ...reader.headers, cookie: [reader.headers.cookie, unlocked].filter(Boolean).join("; "), "x-artifact-share": link.token }, "POST", {
      body: "Through the link", bodyFormat: "lightweight", mentions: [], clientRequestId: randomUUID(),
      scope: { siteId, versionId, entry: { kind: "share", shareId } }, anchor: { kind: "document", schemaVersion: 1, filePath: "index.html" },
    });
    expect(said.status).toBe(201);
  }
  return { owner, reader, slug, versionId, item, token: link.token as string, shareId };
}
type Linked = Awaited<ReturnType<typeof linked>>;

const save = ({ item, versionId }: Pick<Linked, "item" | "versionId">, headers: Headers = {}, path = file, more = "") =>
  send(`${item}/download?version=${versionId}&file=${encodeURIComponent(path)}${more}`, headers);
/** The page in the app, one file, the whole version, and the whole version by the other route. */
const gets = async (at: Pick<Linked, "item" | "versionId">, headers: Headers = {}) => Promise.all([
  send(`${at.item}/preview-address?v=${at.versionId}`, headers), save(at, headers), send(`${at.item}/download?version=${at.versionId}`, headers), send(`${at.item}/export?version=${at.versionId}`, headers),
].map(async reply => (await reply).status));

const all = [200, 200, 200, 200], one = [200, 200, 404, 404], none = [404, 404, 404, 404];
it.each<[string, number[], Parameters<typeof linked>[0], (at: Linked) => Promise<Headers | void>]>([
  ["the owner", all, {}, async ({ owner }) => owner.headers],
  ["a member with access", all, {}, async ({ owner, item }) => { await done(owner, "PUT", `${item}/sharing`, { visibility: "team" }); return (await member()).headers; }],
  ["a person with a valid link", one, {}, async () => {}],
  ["a person with a valid link to this version", one, { pinned: true }, async () => {}],
  ["a person with a valid link who gave its passcode", one, { policy: "passcode" }, async () => {}],
  ["a signed-out browser with the token of the link", all, { writes: false }, async ({ token }) => ({ "x-artifact-share": token })],
  ["a person with a revoked link", none, {}, async ({ owner, item, shareId }) => { await done(owner, "DELETE", `${item}/shares/${shareId}`); }],
  ["a person with an expired link", none, {}, async ({ shareId }) => { await rbacQuery("UPDATE site_shares SET expires_at=1 WHERE id=$1", [shareId]); }],
  ["a person who did not give the link's passcode", none, { policy: "passcode", writes: false }, async () => {}],
  ["a person who gave only the link's earlier passcode", none, { policy: "passcode" }, async ({ owner, item, shareId }) => { await done(owner, "PATCH", `${item}/shares/${shareId}`, { policy: "passcode", passcode: "brandnew" }); }],
  ["a person whose visit is too long ago", none, {}, async ({ reader }) => { await rbacQuery("UPDATE share_access_receipts SET expires_at=1 WHERE user_id=$1", [reader.id]); }],
  ["a person whose session has ended", none, {}, async ({ reader }) => { await rbacQuery("DELETE FROM sessions WHERE user_id=$1", [reader.id]); }],
  ["a signed-out person", none, {}, async () => ({})],
  ["somebody else who is signed in", none, {}, async () => (await member()).headers],
])("%s gets the page, one file and the whole version: %j", async (_, expected, how, change) => {
  const at = await linked(how), headers = await change(at) ?? at.reader.headers;
  expect(await gets(at, headers)).toEqual(expected);
  const reply = await save(at, headers);
  if (expected[1] === 200) expect([await reply.text(), reply.headers.get("x-artifact-version"), reply.headers.get("x-artifact-size")]).toEqual(["First", at.versionId, "5"]);
  // The same words as for an artifact that does not exist, whether or not the file is there.
  else expect([await reply.json(), await (await save(at, headers, "no.csv")).json(), await (await save({ ...at, item: "/api/v1/artifacts/unknown" }, headers)).json()]).toEqual([missing, missing, missing]);
});

it("gives a person with a link no version that the link does not show, and none of another artifact", async () => {
  const at = await linked({ pinned: true }), next = await upload(at.owner, "Second", at.slug), other = await upload(at.owner, "Other"), { headers } = at.reader;
  expect(next.slug).toBe(at.slug);
  expect(await gets(at, headers)).toEqual(one);
  for (const [item, versionId] of [[at.item, next.versionId], [at.item, other.versionId], [`/api/v1/artifacts/${other.slug}`, other.versionId], [`/api/v1/artifacts/${other.slug}`, at.versionId], [at.item, "ver_unknown"]]) {
    expect(await gets({ item, versionId }, headers), item + versionId).toEqual(none);
    expect(await (await save({ item, versionId }, headers)).json()).toEqual(missing);
  }
  // Without a version, nothing says which one is on the screen.
  expect((await send(`${at.item}/download?file=${encodeURIComponent(file)}`, headers)).status).toBe(404);
});

it("gives a colleague no file that the ordinary check has refused, because only a receipt decides", async () => {
  const at = await linked({ writes: false }), next = await upload(at.owner, "Second", at.slug), colleague = await member();
  await done(at.owner, "PUT", `${at.item}/sharing`, { visibility: "team" });
  expect((await save({ ...at, versionId: next.versionId }, colleague.headers)).status).toBe(200);
  const reply = await save({ ...at, versionId: next.versionId }, colleague.headers, file, `&version_id=${at.versionId}`);
  expect([reply.status, await reply.json()]).toEqual([404, missing]);
});

it("keeps back a version that the publication policy does not allow", async () => {
  const at = await linked(), allows = vi.spyOn(publicationPolicy, "allowsRequestVersion").mockResolvedValue(false);
  try { expect(await gets(at, at.reader.headers)).toEqual(none); } finally { allows.mockRestore(); }
});

it("follows a link that is not fixed to one version to the current one, and leaves the earlier", async () => {
  const at = await linked(), next = await upload(at.owner, "Second", at.slug);
  expect([await gets(at, at.reader.headers), await gets({ ...at, versionId: next.versionId }, at.reader.headers)]).toEqual([none, one]);
});

it("gives a person with a link no path outside the folder and no hidden file", async () => {
  const at = await linked();
  for (const path of ["", ".env", "no.csv", "data", "data/", "/index.html", "./index.html", "../index.html", "data/../index.html", "data\\all days.csv", "%2e%2e/index.html"]) {
    const reply = await save(at, at.reader.headers, path);
    expect([path, reply.status, await reply.json()]).toEqual([path, 404, { error: "file not found" }]);
  }
});

it("does not let that visit help a token, a wrong link or an artifact that was taken down", async () => {
  const at = await linked(), { headers } = at.reader, secret = "ahp_" + randomUUID();
  await insertPublishToken({ id: sha256hex(secret), userId: at.reader.id, name: "Laptop", createdAt: Date.now() });
  expect((await send("/api/v1/artifacts", bearer(secret))).status, "the token itself is good").toBe(200);
  for (const wrong of [bearer(secret), { ...headers, ...bearer(secret) }, { ...headers, ...bearer("wrong") }, { ...headers, "x-artifact-share": "wrong" }]) expect((await save(at, wrong)).status).toBe(404);
  for (const wrong of [bearer(secret), { ...headers, ...bearer(secret) }]) expect(await gets(at, wrong)).toEqual(none);
  await rbacQuery("UPDATE sites SET taken_down_at=1 WHERE slug=$1", [at.slug]);
  expect(await gets(at, headers)).toEqual(none);
  // A colleague who could edit it is told, and gets no file either.
  await rbacQuery("UPDATE sites SET taken_down_at=NULL WHERE slug=$1", [at.slug]);
  await done(at.owner, "PUT", `${at.item}/sharing`, { visibility: "team", viewerAccess: "edit" });
  const colleague = await member();
  expect((await save(at, colleague.headers)).status).toBe(200);
  await rbacQuery("UPDATE sites SET taken_down_at=1 WHERE slug=$1", [at.slug]);
  expect((await save(at, colleague.headers)).status).toBe(410);
});

it("sends that person the bytes, and no signed address that would outlive the link", async () => {
  const at = await linked(), store = getDownloads(), url = "https://files.example.test/x?signature=test";
  store.downloadUrl = vi.fn().mockResolvedValue(url);
  try {
    expect(await (await save(at, at.reader.headers, file, "&delivery=direct")).text()).toBe("First");
    expect(store.downloadUrl).not.toHaveBeenCalled();
    expect(await (await save(at, at.owner.headers, file, "&delivery=direct")).json()).toMatchObject({ url });
  } finally { delete store.downloadUrl; }
});
