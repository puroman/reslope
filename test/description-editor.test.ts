import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DESCRIPTION_INPUT_MAX, DescriptionEditor } from "@reslope/ui/reader/details-editor";
import { DESCRIPTION_MAX_CHARS } from "@/lib/site-details";

const render = (description: string | null, canEdit: boolean) =>
  renderToStaticMarkup(createElement(DescriptionEditor, { slug: "abc", description, canEdit, onSaved: () => {}, onError: () => {} }));

it("shows readers the description as text, and nothing when there is none", () => {
  const html = render("Q3 churn review", false);
  expect(html).toContain("Q3 churn review");
  expect(html).not.toContain("<button");
  expect(render(null, false)).toBe("");
});

it("gives editors a button to change it, or to add one", () => {
  expect(render("Q3 churn review", true)).toMatch(/<button[^>]*class="ds-pressable [^"]*viewer-description as-description"[^>]*>.*Q3 churn review/);
  expect(render(null, true)).toContain("Add description");
});

it("caps the field at the server's limit", () => {
  expect(DESCRIPTION_INPUT_MAX).toBe(DESCRIPTION_MAX_CHARS);
});
