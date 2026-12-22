import { expect, it } from "vitest";
import type { ShareBinding, SharePanelData } from "@reslope/contracts/share-panel";
import { rosterAfterChange } from "../packages/ui/sharing/unified-share-model";

const row = (id: string) => ({ id, roleId: "viewer", subject: { type: "user", id }, revision: 1 }) as ShareBinding;
const page = (ids: string[], nextCursor: string | null) =>
  ({ bindings: ids.map(row), bindingCount: 60, nextCursor }) as SharePanelData;

it("moves the offset cursor back when a loaded grant is removed", () => {
  const after = rosterAfterChange(page(["a", "b"], "50"), row("a"), null);
  expect(after.bindings.map(binding => binding.id)).toEqual(["b"]);
  expect(after.nextCursor).toBe("49");
  expect(after.bindingCount).toBe(59);
});

it("keeps the cursor for role changes and new grants", () => {
  expect(rosterAfterChange(page(["a"], "50"), row("a"), { ...row("a"), roleId: "editor" }).nextCursor).toBe("50");
  const added = rosterAfterChange(page(["a"], "50"), null, row("c"));
  expect(added.nextCursor).toBe("50");
  expect(added.bindings.map(binding => binding.id)).toEqual(["c", "a"]);
});
