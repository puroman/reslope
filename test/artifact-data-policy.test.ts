import { describe, expect, it } from "vitest";
import { validateCapabilityDeclaration, type DataRule } from "@reslope/contracts/capabilities";
import { createDataPolicy } from "@/lib/data/policy";

const member = { level: "interact", viewerId: "A" } as const;
const editor = { level: "admin", viewerId: "A" } as const;
const owner = { level: "owner", viewerId: "A" } as const;
const restricted = { level: "view", viewerId: "A" } as const;
const anonymous = { level: "view" } as const;

function declaration(rules: DataRule[] = []) {
  return validateCapabilityDeclaration({ db: { rules } }).declaration;
}

function policy(rules: DataRule[], viewer: Parameters<typeof createDataPolicy>[0]["viewer"] = member) {
  const served = declaration(rules);
  return createDataPolicy({ served, current: served, viewer });
}

describe("artifact document policy", () => {
  it("defaults to view reads and identified interact writes", () => {
    const served = validateCapabilityDeclaration({ db: {} }).declaration;
    const { enabled, canRead, canWrite } = createDataPolicy({ served, current: served, viewer: member });
    expect(enabled).toBe(true);
    expect(canRead("entries/one")).toBe(true);
    expect(canWrite("entries/one")).toBe(true);
    for (const viewer of [restricted, anonymous]) {
      expect(policy([], viewer).canRead("entries/one")).toBe(true);
      expect(policy([], viewer).canWrite("entries/one")).toBe(false);
      const { canRead, canWrite } = policy([{ path: "entries", write: "view" }], viewer);
      expect(canRead("entries/one")).toBe(true);
      expect(canWrite("entries/one")).toBe(false);
    }
    expect(policy([], { level: "interact" }).canWrite("entries/one")).toBe(false);
  });

  it("resolves read and write minimums independently by depth", () => {
    const rules: DataRule[] = [
      { path: "results/today/notes", read: "view" },
      { path: "results", read: "admin", write: "admin" },
    ];
    const { canRead, canWrite } = policy(rules);
    expect(canRead("results/today")).toBe(false);
    expect(canRead("results-public/today")).toBe(true);
    expect(canRead("results/today/notes/one")).toBe(true);
    expect(canRead("results/today/notes-public/one")).toBe(false);
    expect(canWrite("results/today/notes/one")).toBe(false);
    expect(policy(rules, editor).canWrite("results/today/notes/one")).toBe(true);

    const writeOnly: DataRule[] = [{ path: "results", write: "admin" }];
    for (const viewer of [member, editor]) {
      expect(policy(writeOnly, viewer).canRead("results/today")).toBe(true);
      expect(policy(writeOnly, viewer).canWrite("results/today")).toBe(viewer === editor);
    }
  });

  it("gates only the action set by a self rule, including its descendants", () => {
    const { canRead, canWrite } = policy([{ path: "votes/{self}", write: "interact" }]);
    expect(canWrite("votes/A")).toBe(true);
    expect(canWrite("votes/A/notes/one")).toBe(true);
    expect(canWrite("votes/B")).toBe(false);
    expect(canWrite("votes/AA")).toBe(false);
    expect(canRead("votes/A")).toBe(true);
    expect(canRead("votes/B")).toBe(true);
  });

  it("uses the root defaults for the self level even below stricter rules", () => {
    const rules: DataRule[] = [
      { path: "", read: "admin", write: "owner" },
      { path: "drafts", read: "admin", write: "admin" },
      { path: "drafts/{self}", read: "self", write: "self" },
    ];
    const { canRead, canWrite } = policy(rules);
    expect(canRead("entries/one")).toBe(false);
    expect(canWrite("entries/one")).toBe(false);
    expect(canRead("drafts/A")).toBe(true);
    expect(canWrite("drafts/A")).toBe(true);
    expect(policy(rules, restricted).canRead("drafts/A")).toBe(true);
    expect(policy(rules, restricted).canWrite("drafts/A")).toBe(false);
  });

  it("uses document visibility for query rows before applying a limit or counting", () => {
    const rules: DataRule[] = [{ path: "drafts/{self}", read: "self", write: "self" }];
    const { canRead, canWrite } = policy(rules);
    const visible = ["drafts/B", "drafts/A"].filter(canRead);
    expect(visible.slice(0, 1)).toEqual(["drafts/A"]);
    expect(visible).toHaveLength(1);
    expect(canWrite("drafts/A")).toBe(true);
    expect(canWrite("drafts/B")).toBe(false);
    expect(policy(rules, anonymous).canRead("drafts/A")).toBe(false);
  });

  it("uses literal minimums at equal depth and retains matching self gates", () => {
    const rules: DataRule[] = [
      { path: "drafts/{self}", read: "admin", write: "owner" },
      { path: "drafts/A", read: "view" },
      { path: "drafts/B", read: "view", write: "view" },
    ];
    for (const ordered of [rules, [...rules].reverse()]) {
      expect(policy(ordered).canRead("drafts/A")).toBe(true);
      expect(policy(ordered, editor).canWrite("drafts/A")).toBe(false);
      expect(policy(ordered, owner).canWrite("drafts/A")).toBe(true);
      expect(policy(ordered, owner).canRead("drafts/B")).toBe(false);
      expect(policy(ordered, owner).canWrite("drafts/B")).toBe(false);
    }
  });

  it("applies all matching self gates below their selectors and leaves ancestors alone", () => {
    const { canRead, canWrite } = policy([
      { path: "{self}", read: "self" },
      { path: "A/folders/{self}", read: "admin" },
      { path: "B/folders/{self}", read: "self" },
      { path: "A/folders/B/notes", read: "view" },
    ]);
    expect(canRead("A/folders")).toBe(true);
    expect(canRead("A/folders/A/notes")).toBe(false);
    expect(canRead("A/folders/B/notes/one")).toBe(false);
    expect(canRead("B/folders/A/notes")).toBe(false);
    expect(canWrite("B/folders/A/notes")).toBe(true);

    const nested = policy([{ path: "drafts/one/notes/{self}", read: "self" }], anonymous);
    expect(nested.canRead("drafts/one")).toBe(true);
    expect(nested.canRead("drafts/one/notes/A")).toBe(false);
    expect(nested.canRead("drafts/one/notes-public/A")).toBe(true);
  });

  it("keeps data/users private at any level and recognizes complete segments", () => {
    const rules: DataRule[] = [
      { path: "data/users", read: "view", write: "interact" },
      { path: "data/users/B/settings", read: "view", write: "view" },
    ];
    for (const viewer of [member, editor, owner]) {
      const { canRead, canWrite } = policy(rules, viewer);
      expect(canRead("data/users/A/settings")).toBe(true);
      expect(canWrite("data/users/A/settings/one")).toBe(true);
      expect(canRead("data/users/B/settings/one")).toBe(false);
      expect(canWrite("data/users/B/settings/one")).toBe(false);
      expect(canRead("data/users-public/B/settings/one")).toBe(true);
      expect(canWrite("data-public/users/B/settings/one")).toBe(true);
    }
    expect(policy(rules, anonymous).canRead("data/users")).toBe(true);
    expect(policy(rules, anonymous).canRead("data/users/A/settings/one")).toBe(false);
  });

  it("uses the effective view level for a narrowed token or restricted share", () => {
    const rules: DataRule[] = [{ path: "results", read: "admin", write: "view" }];
    expect(policy(rules, editor).canRead("results/today")).toBe(true);
    const { canRead, canWrite } = policy(rules, restricted);
    expect(["results/today"].filter(canRead)).toEqual([]);
    expect(canWrite("results/today")).toBe(false);
  });
});

describe("artifact policy across versions", () => {
  const open = declaration();
  const closed = declaration([{ path: "entries", read: "admin", write: "admin" }]);

  it("requires both versions to allow each action, including a refreshed query", () => {
    const rows = ["entries/one", "other/one"];
    expect(rows.filter(createDataPolicy({ served: open, current: open, viewer: member }).canRead)).toEqual(rows);
    for (const [served, current] of [[open, closed], [closed, open]]) {
      const { enabled, canRead, canWrite } = createDataPolicy({ served, current, viewer: member });
      expect(enabled).toBe(true);
      expect(canRead("entries/one")).toBe(false);
      expect(canWrite("entries/one")).toBe(false);
      expect(rows.filter(canRead)).toEqual(["other/one"]);
      expect(canWrite("other/one")).toBe(true);
    }
    const pinned = createDataPolicy({ served: open, current: closed, viewer: restricted });
    expect(rows.filter(pinned.canRead)).toEqual(["other/one"]);
    expect(pinned.canWrite("other/one")).toBe(false);
  });

  it("retains self gates from either version even beside looser literal rules", () => {
    const privateDrafts = declaration([{ path: "drafts/{self}", read: "self", write: "self" }]);
    const publicDrafts = declaration([{ path: "drafts/B", read: "view", write: "interact" }]);
    for (const [served, current] of [[privateDrafts, publicDrafts], [publicDrafts, privateDrafts]]) {
      const { canRead, canWrite } = createDataPolicy({ served, current, viewer: member });
      expect(canRead("drafts/A")).toBe(true);
      expect(canWrite("drafts/A")).toBe(true);
      expect(canRead("drafts/B")).toBe(false);
      expect(canWrite("drafts/B")).toBe(false);
    }
  });

  it("disables data when either version has no database declaration", () => {
    const cleared = validateCapabilityDeclaration({}).declaration;
    for (const [served, current] of [[open, cleared], [cleared, open], [open, null], [null, open]]) {
      const { enabled, canRead, canWrite } = createDataPolicy({ served, current, viewer: owner });
      expect(enabled).toBe(false);
      expect(canRead("entries/one")).toBe(false);
      expect(canWrite("entries/one")).toBe(false);
    }
  });
});
