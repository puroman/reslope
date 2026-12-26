import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CommentBody } from "@reslope/ui/comments/comment-body";
import { wrongLinks } from "../apps/mobile/src/samples/comment-links";

describe("the light markup of comments", () => {
  it("knows code, named links and bare addresses, opens web addresses only and keeps the rest as typed", () => {
    expect(wrongLinks()).toEqual([]);
  });

  it("marks people and found words in every part, in any order", () => {
    const body = "@Ada and [@Ben](https://example.com) and @Cleo";
    const at = (label: string, start = body.indexOf("@" + label)) => ({ userId: label, label, start, end: start + label.length + 1 });
    const html = (mentions: ReturnType<typeof at>[], query?: string) => renderToStaticMarkup(createElement(CommentBody, { body, format: "lightweight", mentions, query }))
      .replace(/(<a) class="[^"]*"|(class="comment-\w+)[^"]*/g, "$1$2");
    const name = (text: string) => `<span class="comment-mention">${text}</span>`;
    const link = (inside: string) => `<a href="https://example.com/" target="_blank" rel="noopener noreferrer">${inside}</a>`;
    expect(html([at("Ben"), at("Ada"), at("Cleo", 3)])).toBe(`<span>${name("@Ada")} and </span>${link(name("@Ben"))}<span> and @Cleo</span>`);
    expect(html([at("Ada")], "ada")).toContain(name('@<mark class="comment-match">Ada</mark>'));
  });
});
