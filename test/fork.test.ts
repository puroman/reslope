import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as save } from "@/lib/application/edit";
import { POST as fork } from "@/lib/application/fork";
import { DELETE as remove } from "@/lib/application/site";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { getSiteBySlug, listAudit } from "@/lib/db-sites";
import { mintSession } from "@/lib/session";
import { createSite, editSite, forkSite, getSiteView, listVersions } from "@/lib/sites";
import { __resetStorageForTests, getPublisher } from "@/lib/storage";
import type { Site } from "@/lib/types";
import { committed, folderFiles, readVersionFile, testAudit } from "./helpers";

const context = (slug: string) => ({ params: Promise.resolve({ slug }) });
const page = (title: string, text: string) => "<title>" + title + "</title><body>" + text + "</body>";
async function single(title: string, text = "x") {
  return (await createSite({ mode: "paste", html: page(title, text) })).site;
}

async function checkFile(site: Site, versionId: string, path: string, content: string) {
  const view = await getSiteView(site.slug);
  expect(view?.site).toMatchObject({ id: site.id, editToken: site.editToken, currentVersionId: versionId });
  expect(view?.version.id).toBe(versionId);
  expect(await readVersionFile(view!.site.id, view!.version.id, path)).toBe(content);
}

async function duplicate(parent: Site) {
  const result = await forkSite(parent.slug, {});
  expect(result).not.toBeNull();
  const { site, version } = result!;
  expect(site.slug).not.toBe(parent.slug);
  expect(site.id).not.toBe(parent.id);
  expect(site.editToken).not.toBe(parent.editToken);
  expect(site.title).toBe(parent.title + " (copy)");
  expect(site.kind).toBe(parent.kind);
  expect(version.source).toBe("fork");
  expect(await listVersions(site.slug)).toMatchObject([{ id: version.id, number: 1, current: true }]);
  return site;
}

it("starts the folder copy with its own identity and both source files", async () => {
  const home = page("Orig", "home");
  const about = "<h1>about orig</h1>";
  const files = folderFiles({ "index.html": home, "about.html": about });
  const { site } = await createSite({ mode: "folder", files });
  const copy = await duplicate(site);
  expect(copy).toMatchObject({ title: "Orig (copy)", kind: "folder" });
  await checkFile(copy, copy.currentVersionId, "index.html", home);
  await checkFile(copy, copy.currentVersionId, "about.html", about);
});

it("keeps edits independent in both directions and copies the updated tree", async () => {
  const path = "page.html";
  const initial = "<p>base page</p>";
  const files = folderFiles({ "index.html": "<title>Base</title>", [path]: initial });
  const { site } = await createSite({ mode: "folder", files });
  const copy = await duplicate(site);
  await checkFile(copy, copy.currentVersionId, path, initial);

  const change = async (target: Site, content: string) =>
    committed(await editSite(target.slug, { path, content }, testAudit())).version.id;
  const first = await change(copy, "<p>fork edited</p>");
  await checkFile(site, site.currentVersionId, path, initial);
  await checkFile(copy, first, path, "<p>fork edited</p>");

  const second = await change(site, "<p>orig edited</p>");
  await checkFile(copy, first, path, "<p>fork edited</p>");
  await checkFile(site, second, path, "<p>orig edited</p>");
  const next = await duplicate(copy);
  expect(next.id).not.toBe(site.id);
  expect(next.editToken).not.toBe(site.editToken);
  await checkFile(next, next.currentVersionId, path, "<p>fork edited</p>");
});

it("keeps a pasted page as a single file", async () => {
  const copy = await duplicate(await single("Solo", "hi"));
  expect(copy).toMatchObject({ title: "Solo (copy)", kind: "single" });
  await checkFile(copy, copy.currentVersionId, "index.html", page("Solo", "hi"));
});

it("returns no copy for an unknown source", async () => {
  expect(await forkSite("no-such-slug", {})).toBeNull();
});

it("returns the new site's URL and rejects a second request for an absent slug", async () => {
  const source = await single("Route");
  const send = (slug: string) => fork(new Request("http://x/", {
    method: "POST", headers: { "x-edit-token": source.editToken },
  }), context(slug));
  const response = await send(source.slug);
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result.slug).toBeTruthy();
  expect(result.slug).not.toBe(source.slug);
  expect(result).toMatchObject({ url: "/s/" + result.slug, title: "Route (copy)", kind: "single" });
  expect((await send("nope")).status).toBe(404);
});

const forwarded = { "x-forwarded-proto": "https" };
const browser = { ...forwarded, origin: "https://x" };
const endpoint = (slug: string) => "https://x/api/v1/artifacts/" + slug;

async function signIn(providerSubject: string) {
  const user = await upsertUser({ providerSubject, authProvider: "t" });
  const session = await mintSession(new Request("https://x/", { headers: forwarded }), user.id);
  return { id: user.id, cookie: session.cookie.split(";")[0] };
}

function requestCopy(source: Site, cookie?: string) {
  const headers = new Headers({ ...browser, "x-edit-token": source.editToken });
  if (cookie !== undefined) headers.set("cookie", cookie);
  return fork(new Request(endpoint(source.slug) + "/fork", { headers, method: "POST" }), context(source.slug));
}

async function browserCopy(source: Site, cookie?: string) {
  const response = await requestCopy(source, cookie);
  expect(response.status).toBe(200);
  const { slug } = await response.json();
  const copy = await getSiteBySlug(slug);
  expect(copy?.id).not.toBe(source.id);
  expect(copy?.editToken).not.toBe(source.editToken);
  return { copy: copy!, response };
}

async function editWithCookie(copy: Site, cookie: string, content: string) {
  const request = new Request(endpoint(copy.slug) + "/edit", {
    method: "POST", headers: { ...browser, "content-type": "application/json", cookie },
    body: JSON.stringify({ content }),
  });
  const response = await save(request, context(copy.slug));
  expect(response.status).toBe(200);
  const { versionId } = await response.json();
  expect(versionId).not.toBe(copy.currentVersionId);
  await checkFile(copy, versionId, "index.html", content);
}

describe("copies made through a browser", () => {
  beforeEach(async () => {
    await closeDbForTests();
    const directory = await mkdtemp(join(tmpdir(), "copy-owner-"));
    vi.stubEnv("RESLOPE_DATA_DIR", directory);
    __resetStorageForTests();
    vi.stubEnv("RESLOPE_OIDC_ISSUER", "https://idp/oidc");
    vi.stubEnv("RESLOPE_OIDC_CLIENT_ID", "c");
    vi.stubEnv("RESLOPE_OIDC_CLIENT_SECRET", "s");
    return async () => {
      vi.restoreAllMocks();
      await closeDbForTests();
      vi.unstubAllEnvs();
      __resetStorageForTests();
      await rm(directory, { force: true, recursive: true });
    };
  });

  it("lets the signed-in owner edit and then delete the same copy", async () => {
    const source = await single("Src");
    const user = await signIn("forker");
    const { copy } = await browserCopy(source, user.cookie);
    expect(copy).toMatchObject({ ownerId: user.id, anonOwnerId: null });
    await editWithCookie(copy, user.cookie, "<body>mine now</body>");
    const request = new Request(endpoint(copy.slug), { method: "DELETE", headers: { ...browser, cookie: user.cookie } });
    expect((await remove(request, context(copy.slug))).status).toBe(200);
    expect(await getSiteView(copy.slug)).toBeNull();
    await checkFile(source, source.currentVersionId, "index.html", page("Src", "x"));
  });

  it.each(["before copying", "during copying"])("rejects a source change %s", async phase => {
    const source = await single("Src", "v1");
    await expect(forkSite(source.slug, {}, testAudit(), "ver_not_current"))
      .rejects.toMatchObject({ code: "source_changed", statusCode: 409 });
    await checkFile(source, source.currentVersionId, "index.html", page("Src", "v1"));
    if (phase === "before copying") return;

    const publisher = getPublisher("website");
    const transfer = publisher.copyVersionTree.bind(publisher);
    const changed = page("Src", "v2");
    const pending = vi.spyOn(publisher, "copyVersionTree").mockImplementationOnce(async (...args) => {
      committed(await editSite(source.slug, { content: changed }, testAudit()));
      return transfer(...args);
    });
    const count = async () => (await rbacQuery("SELECT COUNT(*) AS n FROM sites", []))[0].n;
    const before = await count();
    const refused = await requestCopy(source);
    pending.mockRestore();
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({
      retryable: true, code: "source_changed", error: expect.stringMatching(/changed while it was being copied/),
    });
    expect(await count()).toBe(before);
    const { copy } = await browserCopy(source);
    await checkFile(copy, copy.currentVersionId, "index.html", changed);
  });

  it("uses the account that submitted the request when two sessions exist", async () => {
    const source = await single("Theirs");
    const other = await signIn("source-owner");
    const caller = await signIn("stranger");
    const { copy } = await browserCopy(source, caller.cookie);
    expect(copy.ownerId).toBe(caller.id);
    expect(copy.ownerId).not.toBe(other.id);
  });

  it("allows the returning anonymous browser to save without sending another link", async () => {
    const source = await single("Anon");
    const cookie = "__Host-reslope_anon=anon_browser_1";
    const { copy } = await browserCopy(source, cookie);
    expect(copy).toMatchObject({ ownerId: null, anonOwnerId: "anon_browser_1" });
    await editWithCookie(copy, cookie, "<body>still mine</body>");
  });

  it("sets the same anonymous identity in storage and the first response", async () => {
    const { copy, response } = await browserCopy(await single("Fresh"));
    const cookie = response.headers.get("set-cookie") ?? "";
    const value = cookie.match(/__Host-reslope_anon=([^;]+)/)?.[1];
    expect(value).toBeTruthy();
    expect(copy.anonOwnerId).toBe(decodeURIComponent(value!));
  });

  it("records each caller separately when the same page is copied twice", async () => {
    const source = await single("Trail");
    const { copy: anonymous } = await browserCopy(source);
    const [first] = await listAudit(anonymous.id);
    expect(first).toMatchObject({
      action: "fork", editorKind: "anon", actorAnonId: anonymous.anonOwnerId, actorUserId: null,
    });
    const user = await signIn("trail-user");
    const { copy: personal } = await browserCopy(source, user.cookie);
    expect(personal.id).not.toBe(anonymous.id);
    const [second] = await listAudit(personal.id);
    expect(second).toMatchObject({ action: "fork", editorKind: "user", actorUserId: user.id });
  });
});
