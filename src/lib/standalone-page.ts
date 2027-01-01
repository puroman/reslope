import { config } from "@/lib/config";
import tokens from "../../packages/ui/design/tokens.min.css?raw";
import styles from "./standalone-page.css?raw";

export { tokens as standaloneTokens };

export function escapePageText(value: string): string {
  return value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

export function standaloneErrorPage({ title, heading, message, actions }: {
  title: string;
  heading: string;
  message: string;
  actions: { href: string; label: string; primary?: boolean }[];
}): string {
  const links = actions.map(({ href, label, primary }) =>
    `<a class="ds-button" data-variant="${primary ? "primary" : "secondary"}" href="${escapePageText(href)}">${escapePageText(label)}</a>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapePageText(title)} — ${escapePageText(config.instanceDisplayName)}</title>
<link rel="icon" href="${escapePageText(config.basePath)}/icon.svg" type="image/svg+xml">
<style>${tokens}${styles}
body{margin:0}*{box-sizing:border-box}.focus-actions{display:flex;flex-wrap:wrap;justify-content:center;gap:var(--space-2)}
</style>${config.instanceLook.styles ? `<style>${config.instanceLook.styles}</style>` : ""}</head><body><main class="ds-focus-surface"><div class="ds-focus-card">
<span class="ds-focus-glyph" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
<circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 3v1"/></svg></span>
<header class="ds-focus-heading"><h1>${escapePageText(heading)}</h1><p>${escapePageText(message)}</p></header>
<div class="focus-actions">${links}</div></div></main></body></html>`;
}
