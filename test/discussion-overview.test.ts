import { expect, it } from "vitest";
import type { CommentOverview, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { allPins, draftPin } from "@reslope/ui/comments/core/overview";
import type { Draft } from "@reslope/ui/comments/core/drafts";

const anchor = { kind: "document", schemaVersion: 1, filePath: "index.html" } as const;
const root = { authorUserId: "u-ben", createdAt: 1, content: { state: "visible", body: "Note" } } as const;
const row = (id: string, status = "open") => ({
  space: { versionId: "v2" }, originalVersion: { number: 2 }, permissions: {},
  thread: { id, anchor, resolution: { status } }, messages: { items: [root, root], nextCursor: null },
}) as unknown as CommentThreadDetail;
const overview = (...ids: string[]): CommentOverview => ({ counts: { open: ids.length, resolved: 0 },
  items: ids.map(id => ({ id, versionId: "v2", versionNumber: 2, anchor, root, replies: 1, answered: false, canAssociateResult: true })) });

it("shows every open comment once, the loaded ones first", () => {
  const pins = allPins([row("b")], overview("a", "b", "c"), new Set());
  expect(pins.map(({ id }) => id)).toEqual(["b", "a", "c"]);
  expect(pins.map(({ version, replies }) => [version, replies])).toEqual([[2, 1], [2, 1], [2, 1]]);
});
it("drops a comment that was resolved since the overview was read", () => {
  expect(allPins([], overview("a", "b"), new Set(["a"])).map(({ id }) => id)).toEqual(["b"]);
});
it("shows the loaded comments while the overview is unknown", () => {
  expect(allPins([row("a", "resolved")], null, new Set())).toMatchObject([{ id: "a", resolved: true }]);
});
it("names a draft without telling the page what it says", () => {
  const draft: Draft & { anchor: typeof anchor } = { kind: "create", scope: { siteId: "site", versionId: "v2", entry: { kind: "main" } }, anchor, body: "Half a thought", requestId: null, updatedAt: 1 };
  expect(draftPin(draft).id).toMatch(/^draft-comment:[0-9a-f]+$/);
});
