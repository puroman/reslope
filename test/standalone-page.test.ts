// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import postcss from "postcss";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ButtonLink, FocusCard } from "@reslope/ui/design";

it("keeps the standalone error page in step with the compact FocusCard and its links", () => {
  const card = document.createElement("div");
  card.innerHTML = renderToStaticMarkup(createElement(FocusCard, {
    title: "Error", description: "Try again", glyph: "!",
    children: (["primary", "secondary"] as const).map(variant =>
      createElement(ButtonLink, { key: variant, variant, href: "/", children: variant })),
  }));
  const sheet = postcss.parse(readFileSync("src/lib/standalone-page.css", "utf8"));

  // The plain page has no Tailwind runtime. Check the utilities and their CSS equivalents together.
  function compare(selector: string, declarations: Record<string, string>, component = selector) {
    const classes = card.querySelector(component)?.classList;
    const styles = new Map<string, string>();
    sheet.walkRules(selector, rule => {
      if (rule.parent === sheet) rule.walkDecls(({ prop, value }) => { styles.set(prop, value); });
    });
    for (const [utility, declaration] of Object.entries(declarations)) {
      expect(classes?.contains(utility), component + " " + utility).toBe(true);
      const [property, value] = declaration.split(": ");
      expect(styles.get(property), selector + " " + property).toBe(value);
    }
  }
  compare(".ds-focus-surface", { "bg-background": "background: var(--background)", "text-foreground": "color: var(--foreground)", "place-items-center": "place-items: center" });
  compare(".ds-focus-card", { "gap-5": "gap: var(--space-5)", "text-center": "text-align: center", "wrap-anywhere": "overflow-wrap: anywhere" });
  compare(".ds-focus-heading", { "gap-2": "gap: var(--space-2)" }, "header");
  compare(".ds-focus-heading h1", { "text-lg/6.5": "font: var(--type-title-2)" }, "header h1");
  compare(".ds-focus-heading p", { "text-(--color-text-secondary)": "color: var(--color-text-secondary)" }, "header p");
  compare(".ds-focus-glyph", { "bg-muted": "background: var(--muted)", "rounded-box": "border-radius: var(--radius-md)" }, '[aria-hidden="true"]');
  compare(".ds-button", { "inline-flex": "display: inline-flex", "rounded-lg": "border-radius: var(--radius)", "px-(--control-pad-md)": "padding: 0 var(--control-pad-md)" });
  compare('.ds-button[data-variant="primary"]', { "bg-primary": "background: var(--primary)", "text-primary-foreground": "color: var(--primary-foreground)" });
  compare('.ds-button[data-variant="secondary"]', { "bg-card": "background: var(--card)", "shadow-xs": "box-shadow: var(--shadow-xs)" });
});
