import type { CapabilityDeclaration } from "@reslope/contracts/capabilities";

export type Starter = {
  id: string;
  title: string;
  description: string;
  aliases: string[];
  instructions: string;
  files: Record<string, string>;
  capabilities?: CapabilityDeclaration;
  previewHtml?: string;
};

// Only trusted, built-in source literals go into these documents. Each export
// stands on its own, including when downloaded without the Reslope runtime.
type Page = Omit<Starter, "files" | "previewHtml"> & {
  css: string;
  body: string;
  script: string;
};

export function page({ css, body, script, ...metadata }: Page): Starter {
  const layout = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${metadata.title}</title>
<style>
:root{--ink:#1a2632;--muted:#576574;--paper:#f4f6f9;--line:#dae0e6;--accent:#274eae;--wash:#ecf1ff}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.48 system-ui,sans-serif;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
main{max-width:1160px;margin:auto;padding:clamp(16px,4vw,54px)}
h1,h2,h3,p,figure{margin:0}
h1,h2,h3{line-height:1.13;letter-spacing:-.035em}
h1{font-size:clamp(32px,5vw,56px)}
h2{font-size:23px}h3{font-size:18px}
small,.muted{font-size:14px;color:var(--muted)}
.kicker{font:600 12px/1.5 ui-monospace,monospace;letter-spacing:.12em;text-transform:uppercase}
.row,header{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
header{justify-content:space-between;border-bottom:1px solid var(--line);padding-bottom:16px;margin-bottom:28px}
header strong{color:var(--accent)}
.stack{display:grid;gap:16px;align-content:start}
.panel{background:white;border:1px solid var(--line);border-radius:16px;padding:clamp(16px,2.4vw,28px)}
label{display:grid;gap:6px;font-size:14px;font-weight:600}
button,select,input,textarea{max-width:100%;font:inherit;color:inherit;background:white;border:1px solid var(--line);border-radius:9px;padding:10px 14px;min-height:44px}
input,select,textarea{font-size:16px;font-weight:400}
button,select,summary,input[type=checkbox]{cursor:pointer}
button{font-weight:600}
button.primary,button[aria-pressed=true]{background:var(--accent);color:white;border-color:transparent}
button:hover:enabled,select:hover{border-color:var(--accent);filter:brightness(.96)}
button:disabled{opacity:.55;cursor:default}
:focus-visible{outline:3px solid #1973e3;outline-offset:3px}
input[type=checkbox]{accent-color:var(--accent);width:21px;height:21px;flex:none;margin:0}
[hidden]{display:none!important}
.pill{display:inline-block;border-radius:20px;padding:4px 10px;font-size:13px;background:var(--wash);color:var(--accent);font-weight:600}
@media(max-width:600px){header{gap:6px;margin-bottom:20px}.row{gap:8px}}
${css}
</style>
</head>
<body>
<main>
${body}
</main>`;
  const end = "\n</body>\n</html>\n";
  const interactive = `
<script>
"use strict";
const $ = selector => document.querySelector(selector);
function node(tag, text, className = "") {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = className;
  return element;
}

${script}
</script>`;
  return {
    ...metadata,
    // A gallery iframe is smaller and runs without scripts. Keep its controls
    // out of the tab order until the person opens their working copy.
    previewHtml: layout.replace("<main>", '<main inert style="zoom:.75">') + end,
    files: { "index.html": layout + interactive + end },
  };
}
