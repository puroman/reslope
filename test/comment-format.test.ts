import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CommentBody } from "@reslope/ui/comments/comment-body";
import { commentTextParts, safeCommentLink } from "@reslope/ui/comments/format";

const parts = (body: string) => commentTextParts(body).map(part => part.kind === "link" ? { [part.text]: part.href } : part.kind === "code" ? { code: part.text } : part.text);

describe("the light markup of comments", () => {
  it("knows code, named links and bare addresses, and keeps the rest as typed", () => {
    expect(parts("Before\n`hello()` [guide](https://example.com) after")).toEqual(
      ["Before\n", { code: "hello()" }, " ", { guide: "https://example.com/" }, " after"]);
    expect(parts("`https://example.com` **no** `open")).toEqual([{ code: "https://example.com" }, " **no** `open"]);
  });

  it("opens web addresses only", () => {
    const body = "<img src=x onerror=alert(1)> [click](javascript:alert)";
    expect(parts(body)).toEqual([body]);
    for (const value of ["javascript:alert(1)", "data:text/html,x", "//example.com", "https://user:pass@example.com", "https://example.com\n", "https://exa mple.com"])
      expect(safeCommentLink(value)).toBeNull();
  });

  it("never turns part of a username into a link to a different host", () => {
    const address = "https://user)name@docs.example/a";
    expect(parts(address)).toEqual([address]);
  });

  it("links the whole path through nested parentheses", () => {
    const address = "https://docs.example/Project_(Plan_(2026))/notes";
    expect(parts(address)).toEqual([{ [address]: address }]);
  });

  it("leaves the punctuation of the sentence outside an address", () => {
    expect(parts("See https://example.com/a。 Then")).toEqual(["See ", { "https://example.com/a": "https://example.com/a" }, "。 Then"]);
    expect(parts("(at https://example.com/a), \"https://example.com/b\".")).toEqual(
      ["(at ", { "https://example.com/a": "https://example.com/a" }, "), \"", { "https://example.com/b": "https://example.com/b" }, "\"."]);
  });

  it("keeps the brackets that belong to an address", () => {
    const address = "https://example.com/Slope_(ski)";
    expect(parts(address)).toEqual([{ [address]: address }]);
    expect(parts(`[slope](${address})!`)).toEqual([{ slope: address }, "!"]);
  });

  it("tells where each part begins in the body", () => {
    const body = "a `b` [c](https://example.com) https://example.com/d.";
    for (const { text, start } of commentTextParts(body)) expect(body.slice(start, start + text.length)).toBe(text);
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
