import { expect, it } from "vitest";
import { messageDTO } from "@/lib/discussions/model";
import { toShare, toShareRow, toSummary } from "@/lib/metadata-model";
import { commentAnchorSchema } from "@reslope/contracts/discussions/contracts";

it("retains the serialized field order used to find a saved draft", () => {
  const anchor = commentAnchorSchema.parse({
    selector: "h1", kind: "html", filePath: "a", schemaVersion: 1,
    viewport: { height: 480, width: 640 }, quote: { suffix: "s", prefix: "p", exact: "title" },
  });
  expect(JSON.stringify(anchor)).toBe('{"kind":"html","schemaVersion":1,"filePath":"a","selector":"h1","quote":{"exact":"title","prefix":"p","suffix":"s"},"viewport":{"width":640,"height":480}}');
});

it("distinguishes missing author data, explicit nulls and deleted content", () => {
  const row = { id: "m", thread_id: "t", author_user_id: "u", is_root: "1", body: "legacy", revision: "2", created_at: "42" };
  const original = { id: "m", threadId: "t", authorUserId: "u", isRoot: true, revision: 2, createdAt: 42, editedAt: null };
  expect(messageDTO(row)).toStrictEqual({ ...original, content: { state: "visible", body: "legacy" } });
  const rich = { body: "new", format: "plain", mentions: [] };
  expect(messageDTO({ ...row, rich_content: JSON.stringify(rich), author_display_name: null, author_avatar_url: null }))
    .toStrictEqual({ ...original, authorDisplayName: null, content: { state: "visible", body: "new" } });
  expect(messageDTO({ ...row, rich_content: rich, deleted_at: "44", deleted_by: "u" }).content)
    .toStrictEqual({ state: "deleted", deletedAt: 44, deletedBy: "u" });
});

it("keeps optional summary columns absent and share credentials private", () => {
  const fields = { slug: "a", entry: "index.html", title: null, kind: null, visibility: null, createdAt: null, updatedAt: null,
    versionCount: 2, officialVersionId: null, officialVersionNumber: null };
  const row = { slug: "a", version_count: "2", description: "", thumbnail_version: null };
  expect(toSummary(row)).toStrictEqual(fields);
  expect(toSummary({ ...row, total_views: "0", taken_down_at: null })).toStrictEqual({ ...fields, totalViews: 0, takenDownAt: null });
  const share = toShareRow({ token: "key", token_hash: "hash", passcode_hash: "secret", created_anon: "u" });
  const visible = toShare(share);
  expect(visible).toMatchObject({ hasPasscode: true, createdAnonId: "u" });
  for (const field of ["token", "tokenHash", "passcodeHash"]) expect(visible).not.toHaveProperty(field);
});
