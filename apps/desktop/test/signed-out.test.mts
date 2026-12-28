import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import { runInNewContext } from "node:vm";
import { forgetScript, looks } from "../src/signed-out.ts";

/** Storage as a page sees it, whose keys are properties. */
const storage = (items: Record<string, string>) => Object.create({ removeItem(this: Record<string, unknown>, key: string) { delete this[key]; }, clear(this: Record<string, unknown>) { for (const key of Object.keys(this)) delete this[key]; } }, Object.getOwnPropertyDescriptors(items));

it("takes away what belongs to the person after a sign-out, and leaves how the interface looks", () => {
  const theirs = { 'artifact:comment-drafts:v1:["ada","site"]': "{}", "sites:recent:v1": "{}", "reslope:pins": "{}", "a later release": "1" };
  const localStorage = storage({ ...theirs, ...Object.fromEntries(looks.map(key => [key, "1"])) }), sessionStorage = storage({ draft: "1" }), window: Record<string, unknown> = {};
  assert.equal(runInNewContext(forgetScript, { window, localStorage, sessionStorage }), true);
  assert.deepEqual([Object.keys(localStorage), Object.keys(sessionStorage), window.reslopeSignedOut], [looks, [], true]);
});

it("knows the names that the interface has for its looks", () => {
  const at = (path: string) => readFileSync(join(import.meta.dirname, "../../..", path), "utf8");
  const sources = ["packages/ui/theme.tsx", "packages/ui/feed/use-feed-view.ts", "packages/ui/feed/rail-header.tsx", "apps/web/src/reader-group.tsx", "packages/ui/comments/activity-panel.tsx", "packages/ui/comments/comment-workspace.tsx"].map(at).join();
  for (const key of looks) assert.ok(sources.includes(JSON.stringify(key)), key);
});
