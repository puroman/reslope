import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import PolicyFields from "@reslope/ui/sharing/policy-fields";

it.each([
  { audience: "tenant", comments: true, organization: false },
  { audience: "private", comments: false, organization: true },
] as const)("limits organization choices for saved $audience access", ({ organization, ...value }) => {
  const markup = renderToStaticMarkup(createElement(PolicyFields, { includeOrganization: organization, value, onChange() {} }));
  expect(markup.includes('value="tenant"')).toBe(organization);
  if (organization) {
    expect(markup).toContain("Private");
    expect(markup).toContain("Members of this organization");
    expect(markup.indexOf("Private")).toBeLessThan(markup.indexOf("Members of this organization"));
    expect(markup).not.toContain("Members of each document&#x27;s tenant");
  } else {
    expect(markup).toContain("Choose access");
    expect(markup).toContain("Current access");
  }
});
