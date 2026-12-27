import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_RETRIEVAL_BUDGETS, formatLocator, renderRetrievalHttpCall, RETRIEVAL_ERROR_HINTS, RETRIEVAL_LIMITS, type PatchEdit } from "@reslope/contracts/retrieval";
import { GET as readText } from "@/lib/application/site-text";
import { POST } from "@/lib/application/edit";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { getSite, listVersions } from "@/lib/db-sites";
import { mintSession } from "@/lib/session";
import { createSite } from "@/lib/sites";
import { getStorage } from "@/lib/storage";
import { folderFiles } from "./helpers";

const origin = "https://patch.example.test";

afterEach(async () => {
  vi.restoreAllMocks();
  await closeDbForTests();
});

async function fixture(text: string, single = false) {
  const owner = await upsertUser({ authProvider: "test", providerSubject: "patch", email: "patch@example.test", emailVerified: true });
  const { cookie } = await mintSession(new Request(origin), owner.id);
  const path = single ? "index.html" : "notes.txt";
  const { site, version } = await createSite(single ? { mode: "paste", html: text } : {
    mode: "folder", files: folderFiles({ "index.html": "<p>Fixture</p>", [path]: text }),
  }, { ownerId: owner.id });
  const edit = (body: object, expected = version.id, key?: string) => POST(new Request(
    origin + "/api/v1/artifacts/" + site.slug + "/edit" + (expected ? "?expected_version=" + expected : ""),
    {
      method: "POST", headers: { origin, cookie: cookie.split(";")[0], "content-type": "application/json", ...(key && { "idempotency-key": key }) },
      body: JSON.stringify(body),
    },
  ), { params: Promise.resolve({ slug: site.slug }) });
  const read = async (versionId = version.id) => Buffer.from(await getStorage().read(site.id, versionId, path)).toString("utf8");
  return { site, version, path, edit, read, cookie: cookie.split(";")[0] };
}

it("patches sequentially, preserves CRLF and UTF-8, and locates each change in the final file", async () => {
  const { site, version, path, edit, read } = await fixture("\uFEFF🦉\r\nHeading\r\nEnd\r\n");
  const body = { path, edits: [
    { old_str: "Heading", new_str: "章节" },
    { old_str: "章节\r\nEnd", new_str: "Final" },
    { old_str: "🦉", new_str: "🦉 café" },
  ] };
  const response = await edit(body, version.id, "fixture-patch-key");
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result).toEqual({ versionId: expect.any(String), edits: [
    { at: formatLocator({ scope: "source", path, bytes: Buffer.byteLength("\uFEFF🦉 café\r\n") }) },
    { at: formatLocator({ scope: "source", path, bytes: Buffer.byteLength("\uFEFF🦉 café\r\n") }) },
    { at: formatLocator({ scope: "source", path, bytes: 3 }) },
  ] });
  expect(await read(result.versionId)).toBe("\uFEFF🦉 café\r\nFinal\r\n");
  expect(await read()).toBe("\uFEFF🦉\r\nHeading\r\nEnd\r\n");
  expect(await getStorage().list(site.id, result.versionId)).toEqual(["index.html", path]);
  expect(await (await edit(body, version.id, "fixture-patch-key")).json()).toEqual(result);
});

it("applies no edits on a missing or ambiguous match, including overlaps", async () => {
  const { site, version, path, edit, read } = await fixture("Left ababa Right");
  for (const [old_str, code] of [["absent", "edit_not_found"], ["aba", "edit_ambiguous"]] as const) {
    const result = await edit({ path, edits: [{ old_str: "Left", new_str: "New" }, { old_str, new_str: "" }] });
    expect(result.status).toBe(400);
    expect(await result.json()).toMatchObject({
      code, hint: RETRIEVAL_ERROR_HINTS[code],
      ...(code === "edit_ambiguous" && { count: 2 }),
      next: { op: "read", args: { slug: site.slug, file: path, version_id: version.id, offset: 0 } },
    });
  }
  expect(await read()).toBe("Left ababa Right");
  expect((await listVersions(site.id)).map(row => row.id)).toEqual([version.id]);
});

it("follows patch recovery into a paged read for a file over 2 MiB", async () => {
  const { site, path, edit, cookie } = await fixture("Start\n" + "x".repeat(2 * 1024 * 1024));
  const result = await edit({ path, edits: [{ old_str: "absent", new_str: "" }] });
  expect(result.status).toBe(400);
  const { next } = await result.json();
  const call = renderRetrievalHttpCall(next);
  const response = await readText(new Request(origin + call.path, { method: call.method, headers: { cookie } }),
    { params: Promise.resolve({ slug: site.slug }) });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ text: expect.stringMatching(/^Start\n/), next: expect.any(String) });
});

it("uses the normal version compare-and-swap when another edit commits during patch preparation", async () => {
  const { site, version, path, edit, read } = await fixture("Before");
  const storage = getStorage();
  const readRange = storage.readRange.bind(storage);
  let winner: string;
  vi.spyOn(storage, "readRange").mockImplementation(async (...args) => {
    // Only the read of the edit has `currentOnly`. The search index reads the same file in the background, at any moment.
    if (!args[5]?.currentOnly || winner) return readRange(...args);
    const response = await edit({ path, content: "Winner" });
    expect(response.status).toBe(200);
    winner = (await response.json()).versionId;
    return readRange(...args);
  });
  const result = await edit({ path, edits: [{ old_str: "Before", new_str: "Loser" }] });
  expect(result.status).toBe(409);
  expect(await result.json()).toMatchObject({ code: "version_conflict", currentVersionId: winner! });
  expect(await read(winner!)).toBe("Winner");
  expect((await getSite(site.id))?.currentVersionId).toBe(winner!);
  expect(await listVersions(site.id)).toHaveLength(2);
  expect(await rbacQuery("SELECT version_id FROM audit_log WHERE site_id=$1 AND action='edit'", [site.id]))
    .toEqual([{ version_id: winner! }]);
  expect((await edit({ path, edits: [{ old_str: "missing", new_str: "" }] }, version.id)).status).toBe(409);
});

it("sends only a small patch for a 700 KB file and preserves content replacement on single sites", async () => {
  const text = "<p>Before</p>\n" + "x".repeat(700 * 1024);
  const { path, edit, read } = await fixture(text, true);
  const body = { path, edits: [{ old_str: "Before", new_str: "After" }] };
  expect(JSON.stringify(body).length).toBeLessThan(DEFAULT_RETRIEVAL_BUDGETS.editRequestChars);
  const patch = await edit(body);
  expect(patch.status).toBe(200);
  const { versionId } = await patch.json();
  expect(await read(versionId)).toBe(text.replace("Before", "After"));
  const replacement = await edit({ content: "Replacement" }, versionId);
  expect(replacement.status).toBe(200);
  const result = await replacement.json();
  expect(result).toMatchObject({ versionId: expect.any(String), kind: "single" });
  expect(result).not.toHaveProperty("edits");
  expect(await read(result.versionId)).toBe("Replacement");
});

it("validates patch shape, enforces the base version, and checks size before reading", async () => {
  const { path, version, edit } = await fixture("Before");
  const edits: PatchEdit[] = [{ old_str: "Before", new_str: "" }];
  expect((await edit({ path, edits, content: "" })).status).toBe(400);
  expect((await edit({ path, edits: [] })).status).toBe(400);
  expect((await edit({ path, edits: Array(65).fill(edits[0]) })).status).toBe(400);
  expect((await edit({ path, edits: [{ old_str: "", new_str: "x" }] })).status).toBe(400);
  expect((await edit({ path: "../notes.txt", edits })).status).toBe(400);
  expect((await edit({ path, edits }, "")).status).toBe(400);
  expect((await edit({ path, edits, baseVersionId: version.id })).status).toBe(400);
  const storage = getStorage();
  vi.spyOn(storage, "sizeOf").mockResolvedValueOnce(RETRIEVAL_LIMITS.maxPatchFileBytes + 1);
  const read = vi.spyOn(storage, "readRange");
  const oversized = await edit({ path, edits });
  expect(oversized.status).toBe(413);
  expect(await oversized.json()).toMatchObject({ hint: expect.stringContaining("update") });
  expect(read).not.toHaveBeenCalled();
});
