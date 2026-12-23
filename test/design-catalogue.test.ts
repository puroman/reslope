// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Avatar, ButtonLink, ConfirmProvider, Dialog, FocusCard, NativeDialog, NativePopover, Panel, Row, Rows, useConfirm } from "@reslope/ui/design";
import { Gallery } from "./design-gallery/gallery";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function element<T extends HTMLElement>(selector: string) {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Missing fixture element: ${selector}`);
  return found;
}

function button(text: string) {
  const found = [...document.querySelectorAll("button")].find(node => node.textContent?.trim() === text);
  if (!found) throw new Error(`Missing fixture button: ${text}`);
  return found;
}

async function mountGallery() {
  await act(() => root.render(createElement(Gallery)));
}

describe("design catalogue", () => {
  it("preserves native semantics for linked actions and custom top-layer surfaces", async () => {
    await act(() => root.render(createElement(NativeDialog, { open: true, "aria-label": "Compare" },
      createElement(Panel, { appearance: "glass" },
        createElement(ButtonLink, { href: "/s/example", variant: "ghost", "aria-label": "Open" }),
        createElement(NativePopover, { id: "example-popover" },
          createElement(Avatar, { name: "Sam", className: "example-avatar", decorative: true }))))));
    const dialog = element<HTMLDialogElement>('dialog[open][aria-label="Compare"]');
    expect(dialog.querySelector('a.ds-button[aria-label="Open"]')?.getAttribute("href")).toBe("/s/example");
    expect(dialog.querySelector('.ds-panel[data-appearance="glass"] #example-popover')?.getAttribute("popover")).toBe("auto");
    expect(dialog.querySelector('.ds-avatar.example-avatar')?.getAttribute("aria-hidden")).toBe("true");
  });

  it("offers a content-sized ghost select and participant-toned avatar sizes", async () => {
    await mountGallery();
    expect(element<HTMLSelectElement>('select[aria-label="Filter activity"]').dataset.variant).toBe("ghost");
    expect(element<HTMLElement>('.ds-avatar[data-size="xl"]').dataset.tone).toBe("4");
    expect(element<HTMLSelectElement>('select:not([data-variant])').hasAttribute("data-variant")).toBe(false);
  });

  it("server-renders the non-overlay specimens", () => {
    const html = renderToString(createElement(Gallery));
    for (const name of [
      "pressable", "button", "field", "label", "hint", "input", "textarea", "select", "search",
      "segmented", "tabs", "switch", "checkbox", "chip", "count", "dot", "avatar", "kbd", "tile",
      "panel", "banner", "progress", "skeleton", "empty", "table", "nav-item", "nav-group", "nav-button", "card",
      "settings-layout", "settings-section", "rows", "row", "stats", "choice-group",
    ]) expect(html).toContain(`ds-${name}`);
  });

  it("renders a focus card and keeps link navigation semantics", () => {
    const markup = renderToString(createElement(FocusCard, {
      title: "Access denied", description: "Try again", size: "wide",
      children: createElement(ButtonLink, { variant: "primary", href: "/home" }, "Back to home"),
    }));
    expect(markup).toMatch(/class="ds-focus-card [^"]*" data-size="wide"/);
    expect(markup).toMatch(/<h1 class="[^"]*">Access denied<\/h1>/);
    expect(markup).toContain('href="/home"');
    expect(markup).toContain('data-variant="primary"');
  });

  it("renders hairline rows with an optional description and end mark", () => {
    const markup = renderToString(createElement(Rows, { "aria-label": "Requested permissions" },
      createElement(Row, { title: "Read", description: "Find, open and export your artifacts" }, "✓"),
      createElement(Row, { title: "custom:scope" })));
    expect(markup).toMatch(/<div aria-label="Requested permissions" class="ds-rows /);
    expect(markup.match(/class="ds-row ds-row-item /g)).toHaveLength(2);
    expect(markup).toMatch(/<span class="ds-row-description [^"]*">Find, open and export your artifacts<\/span>/);
    expect(markup.match(/ds-row-control/g)).toHaveLength(1);
  });

  it("keeps a multi-step dialog's top edge still when placed at the top", async () => {
    await act(() => root.render(createElement(Dialog, { open: true, title: "Share artifact", placement: "top" }, "Body")));
    expect(element(".ds-dialog").dataset.placement).toBe("top");
    await act(() => root.render(createElement(Dialog, { open: true, title: "Share artifact" }, "Body")));
    expect(element(".ds-dialog").dataset.placement).toBeUndefined();
  });

  it("labels the drawer and renders its actions inside the modal", async () => {
    await act(() => root.render(createElement(Dialog, {
      open: true, title: "Notifications", size: "drawer",
      footer: createElement(ButtonLink, { href: "/notifications" }, "View all notifications"),
      children: "Unread notification",
    })));
    const drawer = element<HTMLElement>('[role="dialog"][data-size="drawer"]');
    expect(document.getElementById(drawer.getAttribute("aria-labelledby")!)?.textContent).toBe("Notifications");
    expect(drawer.querySelector("a")?.getAttribute("href")).toBe("/notifications");
  });

  it("labels and describes controls and preserves native state", async () => {
    await mountGallery();
    const input = element<HTMLInputElement>('input[placeholder="Untitled artifact"]');
    expect(input.labels?.[0].textContent).toBe("Title");
    expect(document.getElementById(input.getAttribute("aria-describedby")!)?.textContent).toContain("Shown");
    expect(element<HTMLTextAreaElement>("textarea").labels?.[0].textContent).toBe("Description");
    expect(element<HTMLSelectElement>("select").value).toBe("private");
    expect(element<HTMLInputElement>('input[type="search"]').getAttribute("aria-keyshortcuts")).toBe("/");
    expect(element<HTMLInputElement>('[role="switch"]').checked).toBe(true);
    await act(() => element<HTMLInputElement>('[role="switch"]').click());
    expect(element<HTMLInputElement>('[role="switch"]').checked).toBe(false);
    expect(element<HTMLInputElement>(".ds-checkbox").labels?.[0].textContent).toContain("Checkbox");
    expect(button("Pinned").getAttribute("aria-pressed")).toBe("true");
    expect(button("Disabled").disabled).toBe(true);
    const link = element<HTMLAnchorElement>("a.ds-button");
    expect(link.getAttribute("href")).toBe("#artifacts");
    expect(link.dataset.variant).toBe("secondary");
    expect(element("svg.lucide-upload").getAttribute("stroke-width")).toBe("1.75");
  });

  it("marks the current nav button, folds a nav group and lets a card keep its selected and persistent parts", async () => {
    await mountGallery();
    expect(button("Web pages31").getAttribute("aria-current")).toBe("true");
    expect(button("Packages9").hasAttribute("aria-current")).toBe(false);
    const fold = button("Format");
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    expect(fold.getAttribute("aria-controls")).toBe("gallery-formats");
    await act(() => fold.click());
    expect(button("Format").getAttribute("aria-expanded")).toBe("false");
    expect(element(".ds-nav-group").hasAttribute("data-folded")).toBe(true);
    expect(element(".ds-card").hasAttribute("data-selected")).toBe(true);
    expect(element(".ds-card-leading input").getAttribute("aria-label")).toBe("Select Q3 pricing review");
    expect(element(".ds-card-actions [data-persist]").getAttribute("aria-label")).toBe("Pin");
    expect(element(".ds-card-actions [data-touch]").getAttribute("aria-label")).toBe("Card actions");
    expect(element(".ds-card-actions [data-touch]").hasAttribute("data-compact-touch")).toBe(true);
    expect(element(".ds-card-meta").closest("a")).toBeNull();
  });

  it("labels settings rows and puts hints on their controls", async () => {
    await mountGallery();
    const row = element<HTMLInputElement>('.ds-row [role="switch"]');
    expect(row.labels?.[0].textContent).toBe("Allow comments");
    const select = element<HTMLSelectElement>(".ds-row select");
    expect(select.labels?.[0].textContent).toBe("Who can open new documents");
    expect(document.getElementById(select.getAttribute("aria-describedby")!)?.textContent).toContain("new documents only");
    expect(element("nav[aria-label=Settings] [aria-current=page]").textContent).toBe("Sharing preferences");
    expect(element("h1.ds-settings-title").textContent).toBe("Sharing preferences");
    expect(element("table[aria-label=Members]").closest(".ds-rows")).toBeTruthy();
  });

  it("keeps a setting's source and reset in the control column, and loads tables and rows at their final size", async () => {
    await mountGallery();
    const input = element<HTMLInputElement>('.ds-row input[type="number"]');
    expect(input.labels?.[0].textContent).toBe("Storage per account (bytes)");
    const side = input.closest(".ds-field-side")!;
    expect(side.querySelector(".ds-row-meta")?.textContent).toBe("console5.0 GBUse environment");
    expect(input.closest(".ds-row")!.querySelector(".ds-field-copy .ds-hint")?.textContent).toContain("0 = unlimited");
    const loading = element('table[aria-label="Loading members"]');
    expect(loading.getAttribute("aria-busy")).toBe("true");
    expect([...loading.querySelectorAll("thead th")].map(th => th.textContent)).toEqual(["Member", "Role"]);
    expect(loading.querySelectorAll("tbody tr")).toHaveLength(2);
    expect(element(".ds-row-item[data-loading] .ds-row-title").closest(".ds-row-item")?.getAttribute("aria-hidden")).toBe("true");
    const nav = element<HTMLAnchorElement>("nav[aria-label=Settings] [aria-current=page]");
    expect(nav.title).toBe("Sharing preferences");
  });

  it("selects a choice row from its text", async () => {
    await mountGallery();
    const group = element('[role="radiogroup"][aria-label="Inheritance"]');
    expect(group.querySelector('[role="radio"][aria-checked="true"]')?.closest("label")?.textContent).toContain("Inherit tenant settings");
    const custom = [...group.querySelectorAll("label")].find(node => node.textContent?.includes("Custom settings"))!;
    await act(() => custom.click());
    expect(group.querySelector('[role="radio"][aria-checked="true"]')?.closest("label")?.textContent).toContain("Custom settings");
  });

  it("names radios and tabs and reflects their selection", async () => {
    await mountGallery();
    const row = element('[role="radiogroup"][aria-label="Layout"]');
    expect(row.querySelector('[role="radio"][aria-label="Grid"]')?.getAttribute("aria-checked")).toBe("true");
    await act(() => element('[role="radio"][aria-label="Table"]').click());
    expect(element('[role="radio"][aria-label="Table"]').getAttribute("aria-checked")).toBe("true");
    await act(() => button("Private 12").click());
    expect(button("Private 12").getAttribute("aria-selected")).toBe("true");
    expect(element('[role="tabpanel"]:not([hidden])').textContent).toBe("Private artifacts");
    expect(element('[role="progressbar"]').getAttribute("aria-valuenow")).toBe("62");
    expect(element(".ds-skeleton").getAttribute("aria-hidden")).toBe("true");
    expect(element('[role="img"][aria-label="Sam Kim"]').textContent).toBe("S");
    expect(element('[aria-current="page"]').textContent).toContain("Artifacts");
    expect(element('table[aria-label="Artifacts"] th[scope="row"]').textContent).toBe("Q3 pricing review");
  });

  it("renders overlays through their triggers with named roles", async () => {
    await mountGallery();
    await act(() => button("Menu").click());
    expect(element('[role="menu"] [role="menuitem"]').textContent).toBe("Open");
    expect(element('[role="menu"] [role="separator"]')).toBeTruthy();
    await act(() => element<HTMLElement>('[role="menuitem"]').click());
    await act(() => button("Rich menu").click());
    expect(element('[role="menuitemradio"][aria-checked="true"]').textContent).toContain("Private");
    await act(() => element<HTMLElement>('[role="menuitemradio"][aria-checked="false"]').click());
    expect(element('[role="menuitemradio"][aria-checked="true"]').textContent).toContain("Organization");
  });

  it("cancels queued confirmations when their provider unmounts", async () => {
    const outcomes: (boolean | string | null)[] = [];
    function Requests() {
      const { confirm, prompt } = useConfirm();
      return createElement("button", { onClick: () => {
        void confirm({ title: "Delete artifact?" }).then(value => outcomes.push(value));
        void prompt({ title: "Rename", label: "Title" }).then(value => outcomes.push(value));
      } }, "Request");
    }
    await act(() => root.render(createElement(ConfirmProvider, { children: createElement(Requests) })));
    await act(() => button("Request").click());
    expect(element('[role="alertdialog"]').textContent).toContain("Delete artifact?");
    await act(() => root.render(null));
    expect(outcomes).toHaveLength(2);
    expect(outcomes).toContain(false);
    expect(outcomes).toContain(null);
  });
});
