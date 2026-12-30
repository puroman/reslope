import { expect, it, vi } from "vitest";
import { coverDesign, withCoverDescription } from "@reslope/contracts/covers";
import { allowedToDesign, readJacket, saveJacket } from "../apps/web/src/cover-edit";

const status = {
  draft: false, lifecycle: { state: "active" as const }, official: null,
  recommended: { slug: "birds", versionId: "latest/4", basis: "latest" as const },
};
const metadata = {
  status, description: "Wetland survey",
  slug: "birds", title: "Field notes", kind: "single", version: { id: "latest/4" },
  details: { tags: ["type:research"] }, permissions: { canRename: true },
};
const colors = { paper: "#1b2546", accent: "#b4e278" };
const print = { template: "research" as const, colors, edition: 21, artwork: [{ x: 20, y: 10, w: 80, h: 32, fill: "accent" }] };
const preview = { revision: 13, source: "card", card: print, coverVersionId: metadata.version.id };
const item = { status, id: "birds", title: "Field notes", kind: "single" as const, permissions: { canRename: true, canDelete: false, canManageSharing: false } };
function answers(meta: unknown, state: unknown, conflict = false) {
  return vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method && init.method !== "GET") return conflict
      ? Response.json({ error: "The cover changed" }, { status: 409 }) : Response.json({ revision: 14 });
    return Response.json(String(url).endsWith("/preview") ? state : meta);
  });
}
const read = (request: typeof fetch) => readJacket(request, "birds", new AbortController().signal);

it("limits design to current, editable library cards with the appearance preference on", () => {
  expect(allowedToDesign(item, true)).toBe(true);
  expect(allowedToDesign(item, false)).toBe(false);
  for (const state of [undefined, { ...status, recommended: null }, { ...status, draft: true },
    { ...status, recommended: { ...status.recommended, slug: "other" } }]) {
    expect(allowedToDesign({ ...item, status: state }, true)).toBe(false);
  }
  expect(allowedToDesign({ ...item, kind: "document" }, true)).toBe(false);
  expect(allowedToDesign({ ...item, permissions: undefined }, true)).toBe(false);
  expect(allowedToDesign({ ...item, takenDownAt: 5 }, true)).toBe(false);
  expect(allowedToDesign({ ...item, history: { href: "/s/birds?v=1", preview: "1" } }, true)).toBe(false);
});

it("opens a custom drawing without replacing its colors and guards writes and removal against both kinds of edit", async () => {
  const request = answers(metadata, preview);
  const view = await read(request);
  expect(view?.card).toEqual(print);
  expect(view?.replace).toBe(false);
  await saveJacket(request, view!, print);
  await saveJacket(request, view!, null);
  const writes = request.mock.calls.slice(2);
  expect(writes.map(([path, options]) => [path, options?.method])).toEqual(["PUT", "DELETE"].map(method => [
    "/api/v1/artifacts/birds/preview?expected_version=latest%2F4&expected_preview_revision=13&expected_recommendation=latest%2F4", method,
  ]));
  expect(JSON.parse(String(writes[0][1]?.body))).toEqual({ card: print });
  expect(writes[1][1]?.body).toBeUndefined();
});

it("keeps the same automatic picture when a long Unicode description becomes a cover", async () => {
  const description = "A" + "🌱".repeat(110) + " wetland survey";
  const saved = await read(answers({ ...metadata, description }, { source: "default", revision: 0 }));
  expect(saved?.description).toBe("A" + "🌱".repeat(109));
  const card = { template: "research" as const, headline: metadata.title };
  expect(coverDesign({ ...card, summary: description }, metadata.slug))
    .toEqual(coverDesign({ ...card, ...withCoverDescription(saved!.initial, saved!.description) }, metadata.slug));
});

it("never writes the old description back when someone edits only a color", async () => {
  const request = answers(metadata, { source: "default", revision: 0 });
  const view = (await read(request))!;
  const tinted = { ...view.initial, colors };
  await saveJacket(request, view, tinted);
  const { card } = JSON.parse(String(request.mock.calls[2][1]?.body));
  expect(card).toEqual({ template: "research", useDescription: true, colors });
  expect(withCoverDescription(card, view.description).summary).toBe("Wetland survey");
  expect(withCoverDescription(card, null).summary).toBeUndefined();
  expect(withCoverDescription(card, "School survey").summary).toBe("School survey");
  expect(withCoverDescription({ template: "research", summary: "Custom" }, "Other").summary).toBe("Custom");
});

it("protects a custom capture, refuses unavailable versions and never infers a missing guard", async () => {
  expect((await read(answers(metadata, { source: "png", revision: 3 })))?.replace).toBe(true);
  expect((await read(answers(metadata, { source: "card", card: { headline: "Photo" }, revision: 4 })))?.replace).toBe(true);
  const view = await read(answers(metadata, { source: "default", revision: 0 }));
  expect(view?.template).toBe("research");
  expect(view?.initial).toEqual({ template: "research", useDescription: true });
  expect(view?.description).toBe("Wetland survey");
  expect(view?.card).toBeUndefined();
  for (const value of [undefined, { ...status, recommended: null }, { ...status, draft: true },
    { ...status, lifecycle: { state: "retired" } }, { ...status, recommended: { ...status.recommended, basis: "replacement" } }]) {
    const request = answers({ ...metadata, status: value }, preview);
    expect(await read(request)).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(1);
  }
  expect(view?.replace).toBe(false);
  for (const meta of [{ ...metadata, kind: "document" }, { ...metadata, permissions: {} }, { ...metadata, slug: "other" },
    { ...metadata, status: { recommended: { slug: "birds", versionId: "v1", basis: "official" } } }]) {
    expect(await read(answers(meta, preview))).toBeUndefined();
  }
  for (const state of [{ ...preview, coverVersionId: "v2" }, { ...preview, revision: undefined }, { ...preview, revision: -1 },
    { ...preview, card: { ...print, artwork: "file:///example.svg" } }, { ...preview, card: null, coverVersionId: undefined },
    { ...preview, card: { template: "unknown" }, coverVersionId: undefined }]) {
    expect(await read(answers(metadata, state))).toBeUndefined();
  }
});

it("stops on a conflict and never sends another write automatically", async () => {
  const request = answers(metadata, preview, true);
  await expect(saveJacket(request, (await read(request))!, print)).rejects.toMatchObject({ status: 409 });
  expect(request).toHaveBeenCalledTimes(3);
});
