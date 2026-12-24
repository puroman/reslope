import { createElement } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { noFilters } from "@reslope/ui/comments/core/view";
import { CommentBody } from "@reslope/ui/comments/comment-body";
import { ThreadView } from "@reslope/ui/comments/thread-view";
import { DiscussionList } from "@reslope/ui/comments/discussion-list";

vi.mock("@/components/locale-provider", () => ({ useLocale: () => "en", useT: () => (text: string) => text }));

function preview(surface: string, excerpt: string) {
  const anchor = { kind: "document", filePath: "index.html", schemaVersion: 1 };
  const root = { id: "root", createdAt: 1, isRoot: true, content: { state: "visible", body: "A comment" } };
  const detail = {
    space: { siteId: "site", versionId: "v1", entry: { kind: "main" } },
    permissions: { canReply: false, canResolve: false, messages: {} },
    messages: { items: [root], nextCursor: null },
    thread: { anchor, resolution: { status: "open" }, context: { excerpt } },
  } as unknown as CommentThreadDetail;
  const idle = vi.fn();
  if (surface === "list") return render(createElement(DiscussionList, {
    feed: {} as never, state: { drawn: true, busy: false, hasMore: false, problem: null } as never, counts: null, rows: [detail], filters: noFilters,
    options: { versions: [], shares: [], authors: [] }, filePath: "index.html", shownVersion: "v1", unread: new Set<string>(), onChoose: idle, onResolve: idle }));
  const actions = { edit: idle, remove: idle, react: idle, locate: idle, toggleResolved: idle, moreReplies: idle };
  return render(createElement(ThreadView, { detail, actions, busy: false, endpoint: "/api/v1/artifacts/test/comments" }));
}

it("quotes a whole-file comment compactly in the thread and names the page in the list", () => {
  const thread = preview("thread", "文".repeat(2000)), list = preview("list", "文".repeat(2000));
  expect(thread).toContain("Comment on the whole file");
  expect(thread).toContain("文".repeat(120) + "…");
  expect(thread).not.toContain("文".repeat(121));
  expect(list).toContain("Whole page");
  expect(list).not.toContain("文");
});

const body = '`code` [link](https://example.com) <img src=x onerror=alert(1)>';
it.each([undefined, "plain"] as const)("leaves formatting syntax visible for %s messages", format => {
  const markup = render(createElement(CommentBody, format ? { body, format } : { body }));
  expect(markup).toContain("`code` [link]");
  expect(markup).not.toMatch(/<code|<a |<img/);
});
it("permits code and isolated links while escaping embedded HTML", () => {
  const markup = render(createElement(CommentBody, { body, format: "lightweight" }));
  expect(markup).toMatch(/<code class="[^"]*">code<\/code>/);
  expect(markup).toContain('rel="noopener noreferrer"');
  expect(markup).toContain("&lt;img");
  expect(markup).not.toContain("<img");
});
