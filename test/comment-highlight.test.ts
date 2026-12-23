import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CommentHighlight } from "@reslope/ui/comments/comment-highlight";

const html = (text: string, query?: string) => renderToStaticMarkup(createElement(CommentHighlight, { text, query })).replace(/class="(\S+)[^"]*"/g, 'class="$1"');
const match = (value: string) => `<mark class="comment-match">${value}</mark>`;

it("escapes surrounding HTML and marks every literal hit with its original case", () => {
  expect(html("<script>A+B a+b</script>", "a+b")).toBe(
    "&lt;script&gt;" + match("A+B") + " " + match("a+b") + "&lt;/script&gt;");
  expect(html("<b>A+B a+b aaab</b>", "a+b")).toBe(
    "&lt;b&gt;" + match("A+B") + " " + match("a+b") + " aaab&lt;/b&gt;");
});
it("keeps adjacent characters intact after an emoji", () => {
  expect(html("😀中文", "😀")).toBe(match("😀") + "中文");
});
it.each([" ", undefined])("does not add marks for %s", query => {
  expect(html("unchanged", query)).toBe("unchanged");
});
it.each(["\uD800", "\uDFFF", "a\uD800b"])("can display a search cut through a surrogate pair %j", query => {
  expect(() => new RegExp(`(${query})`, "giu")).not.toThrow();
  expect(html(query, query)).toBe(match(query));
});
