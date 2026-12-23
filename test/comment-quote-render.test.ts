import { createElement } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { CommentBody } from "@reslope/ui/comments/comment-body";
import { ThreadView } from "@reslope/ui/comments/thread-view";
import { DiscussionRow } from "@reslope/ui/comments/discussion-list";

vi.mock("@/components/locale-provider", () => ({ useLocale: () => "en", useT: () => (text: string) => text }));

function preview(surface: string, excerpt: string) {
  const anchor = { kind: "document", filePath: "index.html", schemaVersion: 1 };
  const root = { id: "root", createdAt: 1, isRoot: true, content: { state: "visible", body: "A comment" } };
  const detail = {
    permissions: { canReply: false, messages: {} },
    messages: { items: [root], nextCursor: null },
    thread: { anchor, resolution: { status: "open" }, context: { excerpt } },
  } as unknown as CommentThreadDetail;
  const props = { detail, source: "Main" }, idle = vi.fn();
  if (surface === "list") return render(createElement(DiscussionRow, { ...props, onChoose: idle }));
  const actions = { reply: idle, edit: idle, remove: idle, react: idle, locate: idle, toggleEnded: idle, moreReplies: idle };
  return render(createElement(ThreadView, { ...props, actions, busy: false, endpoint: "/api/sites/test/comments" }));
}

it.each(["list", "thread"])("keeps a whole-document quote compact in the %s", surface => {
  const markup = preview(surface, "文".repeat(2000));
  expect(markup).toContain("Comment on the whole file");
  expect(markup).toContain("文".repeat(30) + "…");
  expect(markup).not.toContain("文".repeat(31));
});

const body = '`code` [link](https://example.com) <img src=x onerror=alert(1)>';
it.each([undefined, "plain"] as const)("leaves formatting syntax visible for %s messages", format => {
  const markup = render(createElement(CommentBody, format ? { body, format } : { body }));
  expect(markup).toContain("`code` [link]");
  expect(markup).not.toMatch(/<code>|<a |<img/);
});
it("permits code and isolated links while escaping embedded HTML", () => {
  const markup = render(createElement(CommentBody, { body, format: "lightweight" }));
  expect(markup).toContain("<code>code</code>");
  expect(markup).toContain('rel="noopener noreferrer"');
  expect(markup).toContain("&lt;img");
  expect(markup).not.toContain("<img");
});
