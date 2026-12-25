import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import PolicyFields from "@reslope/ui/sharing/policy-fields";

it("offers a workspace its members as an audience, after Private", () => {
  const markup = renderToStaticMarkup(createElement(PolicyFields, { value: { audience: "private", comments: false }, onChange() {} }));
  expect(markup).toContain('value="tenant"');
  expect(markup).toContain("Members of this workspace");
  expect(markup.indexOf("Private")).toBeLessThan(markup.indexOf("Members of this workspace"));
  expect(markup).not.toContain("Members of each document&#x27;s tenant");
});
