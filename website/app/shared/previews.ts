import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ARCADE_GAMES, INITIAL_ARTIFACTS, type MockArtifact } from "./fixtures.ts";

const MASCOT_DATA_URI = `data:image/webp;base64,${readFileSync(join(import.meta.dirname, "croissant-mascot.webp")).toString("base64")}`;
const CROISSANT_HTML = readFileSync(join(import.meta.dirname, "croissant-cup.html"), "utf8");
const GAME_COVER = readFileSync(join(import.meta.dirname, "../../public/neon-reaper.webp")).toString("base64");
const GAME_HTML = readFileSync(join(import.meta.dirname, "neon-reaper.html"), "utf8");
const ARCADE_HTML = readFileSync(join(import.meta.dirname, "games/arcade.html"), "utf8");

function esc(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

const SANS = 'font-family="-apple-system,Inter,sans-serif"', MONO = 'font-family="ui-monospace,Menlo,monospace"';
const bar = (x: number, y: number, width: number, height: number, fill: string, opacity = 1) =>
  `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${height / 2}" fill="${fill}" opacity="${opacity}"/>`;
const block = (x: number, y: number, width: number, height: number, fill: string, opacity = 1, rx = 16) =>
  `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${rx}" fill="${fill}" opacity="${opacity}"/>`;
const words = (x: number, y: number, size: number, fill: string, text: string, extra = SANS) =>
  `<text x="${x}" y="${y}" fill="${fill}" font-size="${size}" font-weight="600" ${extra}>${esc(text)}</text>`;

/** The picture of a sample artifact, at 640 x 400: one title and one thing to look at, so it still reads on a card 250px wide. */
function buildThumbSvg(art: MockArtifact, face: string): string {
  const accent = art.accentHex, deep = art.accentSecondaryHex;
  const ink = "#18181b", soft = "#a1a1aa", line = "#ececee";
  const pictures: Record<string, () => [background: string, content: string]> = {
    "neon-reaper": () => ["#f6f4ea", `<image href="data:image/webp;base64,${GAME_COVER}" width="640" height="400"/>`],
    "croissant-cup": () => ["#f5f2ea",
      `<text x="44" y="102" fill="#b45309" font-size="18" font-weight="700" letter-spacing="1.2" ${SANS}>4 FRIENDS · WORKOUT RACE</text>`
      + `<text x="44" y="176" fill="#141416" font-size="60" font-weight="900" letter-spacing="-2.4" ${SANS}>CROISSANT</text>`
      + `<text x="44" y="234" fill="#141416" font-size="60" font-weight="900" letter-spacing="-2.4" ${SANS}>CUP</text>`
      + block(44, 268, 108, 36, "#141416", 1, 18) + words(64, 292, 17, "#f5f2ea", "5/7 sets")
      + block(162, 268, 112, 36, "#facc15", 1, 18) + words(181, 292, 17, "#141416", "Live race")
      + `<image href="${MASCOT_DATA_URI}" x="366" y="76" width="236" height="236" preserveAspectRatio="xMidYMid meet"/>`],
    "espresso-dial": () => ["#1c1410",
      words(48, 80, 20, "#d6b89c", "Ethiopia · Washed") + words(48, 146, 56, "#fef3c7", "18g → 38g")
      + block(48, 184, 152, 36, "#f59e0b", 1, 18) + words(68, 208, 17, "#1c1410", "29s · sweet")
      + `<path d="M48 336C120 330 190 282 290 264S460 278 592 246" fill="none" stroke="#f59e0b" stroke-width="6" stroke-linecap="round"/>`
      + `<circle cx="320" cy="264" r="10" fill="#fef3c7" stroke="#f59e0b" stroke-width="4"/>`],
    "split-tab": () => ["#ecfdf5",
      words(48, 84, 20, "#047857", "Friday Ramen · 4 friends") + words(48, 154, 60, "#064e3b", "£24.50") + words(260, 154, 22, "#059669", "each")
      + [0, 1, 2, 3].map(i => `<circle cx="${74 + i * 56}" cy="242" r="22" fill="${["#047857", "#0d9488", "#2563eb", "#d97706"][i]}"/>`).join("")
      + block(48, 298, 240, 44, "#064e3b", 1, 22) + words(88, 326, 18, "#ecfdf5", "Copy split link")],
    "weekend-vinyl": () => ["#1e1b4b",
      `<circle cx="476" cy="204" r="136" fill="#0f0d26" stroke="#312e81" stroke-width="6"/>`
      + `<circle cx="476" cy="204" r="96" fill="none" stroke="#4338ca" stroke-width="2" opacity=".6"/>`
      + `<circle cx="476" cy="204" r="46" fill="#fb7185"/>` + `<circle cx="476" cy="204" r="10" fill="#1e1b4b"/>`
      + words(48, 118, 20, "#a5b4fc", "Side A · 42 min") + words(48, 178, 44, "#ffffff", "Weekend") + words(48, 226, 44, "#ffffff", "Vinyl")
      + block(48, 272, 166, 38, "#fb7185", 1, 19) + words(74, 297, 17, "#ffffff", "Spin random")],
    "dark-canvas-telemetry": () => ["#0d1117", words(48, 76, 22, "#a1a1aa", "First paint") + words(48, 142, 60, "#f4f4f5", "84 ms")
      + `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${accent}" stop-opacity=".32"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></linearGradient></defs>`
      + `<path d="M0 330C70 318 110 322 170 292S280 300 340 262 450 268 510 226 600 214 640 200V400H0Z" fill="url(#g)"/>`
      + `<path d="M0 330C70 318 110 322 170 292S280 300 340 262 450 268 510 226 600 214 640 200" fill="none" stroke="${accent}" stroke-width="5"/>`],
    "mobile-gesture-spec": () => ["#10282d", words(48, 92, 38, "#ffffff", "Blur Drawer") + words(48, 130, 20, "#9fb8bb", "Swipe from the edge")
      + block(376, 56, 200, 400, "#1a3a40", 1, 36) + block(376, 56, 142, 400, "#24494f", 1, 36)
      + `<circle cx="412" cy="100" r="14" fill="${accent}"/>` + bar(436, 95, 58, 10, "#ffffff", .8)
      + bar(400, 146, 84, 10, accent) + bar(400, 180, 94, 10, "#ffffff", .3) + bar(400, 214, 66, 10, "#ffffff", .3) + bar(400, 248, 78, 10, "#ffffff", .3)],
    "brand-identity-board": () => ["#ffffff", ["#18181b", "#74e1db", "#0f766e", "#e4e4e7"].map((hex, i) => `<rect x="${i * 160}" width="160" height="${i % 2 ? 250 : 290}" fill="${hex}"/>`).join("")
      + words(48, 356, 34, ink, "Brand Identity")],
    "launch-checklist-live": () => ["#ffffff", words(48, 88, 36, ink, "Release 0.5") + [0, 1, 2, 3].map(i => {
      const y = 136 + i * 58, done = i < 3;
      return `<circle cx="64" cy="${y + 16}" r="15" fill="${done ? deep : "none"}" stroke="${done ? deep : "#d4d4d8"}" stroke-width="3"/>`
        + (done ? `<path d="M57 ${y + 16}l5 5 10-10" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>` : "")
        + bar(100, y + 10, [300, 236, 336, 260][i], 12, done ? "#d4d4d8" : ink, done ? 1 : .75);
    }).join("")],
    "cli-reference-guide": () => ["#ffffff", words(48, 88, 36, ink, "CLI Field Guide") + block(48, 132, 544, 300, "#18181b", 1, 20)
      + words(80, 188, 22, "#f4f4f5", "$ reslope publish ./report", MONO) + words(80, 230, 22, accent, "✓ Published", MONO) + words(80, 272, 22, "#71717a", "origin/s/field-guide", MONO)
      + words(80, 334, 22, "#f4f4f5", "$ reslope access guide team", MONO)],
    "onboarding-funnel-q4": () => ["#ffffff", words(48, 88, 36, ink, "First share") + [544, 420, 306, 212].map((width, i) => block(48, 132 + i * 58, width, 42, i === 3 ? deep : accent, i === 3 ? 1 : .22 + i * .2, 12)).join("")],
    "q4-design-review": () => ["#ffffff", words(48, 88, 36, ink, "Navigation") + words(48, 122, 20, soft, "Before and after")
      + [0, 1].map(i => { const x = 48 + i * 284; return block(x, 160, 260, 280, "#f6f6f7", 1, 18) + block(x, 160, 78, 280, i ? accent : "#e4e4e7", i ? .5 : 1, 18)
        + [0, 1, 2].map(row => bar(x + 18, 190 + row * 28, [42, 34, 38][row], 8, i ? deep : "#a1a1aa", row && i ? .4 : .9)).join("")
        + [0, 1, 2, 3].map(cell => block(x + 96 + cell % 2 * 76, 182 + Math.floor(cell / 2) * 80, 64, 60, "#ffffff", 1, 10)).join(""); }).join("")],
    "weekly-metrics": () => ["#ffffff", words(48, 76, 20, soft, "Active this week") + words(48, 132, 52, ink, "1,284")
      + [96, 128, 112, 164, 148, 204, 236].map((height, i) => block(48 + i * 79, 420 - height, 63, height, i === 6 ? deep : accent, i === 6 ? 1 : .55, 10)).join("")],
    "interview-notes": () => ["#fff1f2", words(48, 128, 76, deep, "“") + words(48, 170, 34, ink, "I just send the link") + words(48, 216, 34, ink, "and we talk there.") + words(48, 330, 20, deep, "5 teams · 9 calls")],
    "pricing-calculator": () => ["#ffffff", words(48, 88, 36, ink, "Pricing") + words(48, 176, 60, ink, "$48") + words(170, 176, 22, soft, "a month")
      + bar(48, 238, 544, 12, line) + bar(48, 238, 330, 12, deep) + `<circle cx="378" cy="244" r="18" fill="#ffffff" stroke="${deep}" stroke-width="6"/>`
      + bar(48, 312, 544, 12, line) + bar(48, 312, 180, 12, accent) + `<circle cx="228" cy="318" r="18" fill="#ffffff" stroke="${accent}" stroke-width="6"/>`],
    "launch-poster": () => [deep, `<circle cx="470" cy="210" r="190" fill="${accent}" opacity=".35"/><circle cx="470" cy="210" r="120" fill="${accent}" opacity=".6"/>` + words(48, 300, 60, "#ffffff", "Ship it.")],
  };
  const [background, content] = (pictures[art.slug] ?? (() => ["#ffffff", words(48, 88, 34, ink, art.title.length > 28 ? art.title.slice(0, 29).replace(/\s+\S*$/, "") : art.title)
    + [540, 500, 524, 320].map((width, i) => bar(48, 136 + i * 34, width, 12, line)).join("") + block(48, 296, 544, 160, accent, .16)]))();
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400" width="640" height="400">${face && `<style>${face}</style>`}<rect width="640" height="400" fill="${background}"/>${content}</svg>`;
}

function buildIconSvg(art: MockArtifact): string {
  if (art.slug === "croissant-cup") {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
      <rect width="64" height="64" rx="14" fill="#18181b"/>
      <image href="${MASCOT_DATA_URI}" x="6" y="6" width="52" height="52" preserveAspectRatio="xMidYMid meet"/>
    </svg>`;
  }
  const letter = art.title.trim()[0]?.toUpperCase() ?? "R";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
    <rect width="64" height="64" rx="14" fill="${art.accentSecondaryHex}"/>
    <circle cx="48" cy="16" r="10" fill="${art.accentHex}" opacity="0.35"/>
    <text x="32" y="42" text-anchor="middle" fill="#ffffff" font-family="-apple-system,Inter,sans-serif" font-size="28" font-weight="600">${esc(letter)}</text>
  </svg>`;
}

function buildPreviewHtml(art: MockArtifact, face: string): string {
  const isDarkCanvas = art.canvasColor.startsWith("#0") || art.canvasColor.startsWith("#1");
  return `<!doctype html>
<html lang="en"${isDarkCanvas ? ' data-theme="dark"' : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(art.title)}</title>
<style>
  ${face}
  :root {
    --bg: ${art.canvasColor};
    --surface: ${isDarkCanvas ? "#161b24" : "#ffffff"};
    --muted: ${isDarkCanvas ? "#1e2532" : "#f4f4f5"};
    --border: ${isDarkCanvas ? "rgba(255,255,255,0.10)" : "#e4e4e7"};
    --ink: ${isDarkCanvas ? "#f4f4f5" : "#18181b"};
    --sub: ${isDarkCanvas ? "#a1a1aa" : "#52525b"};
    --accent: ${art.accentHex};
    --accent2: ${art.accentSecondaryHex};
  }
  html[data-theme="dark"] {
    --bg: ${art.canvasDarkColor};
    --surface: #181a20;
    --muted: #22252e;
    --border: rgba(255,255,255,0.10);
    --ink: #f4f4f5;
    --sub: #a1a1aa;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 48px 28px 80px;
    background: var(--bg);
    color: var(--ink);
    font: 400 15px/1.55 -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", system-ui, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .wrap { max-width: 820px; margin: 0 auto; display: grid; gap: 20px; }
  .eyebrow { display: inline-flex; align-items: center; gap: 8px; font: 600 11px/1 ui-monospace, Menlo, monospace; letter-spacing: .04em; text-transform: uppercase; color: var(--accent2); }
  html[data-theme="dark"] .eyebrow { color: var(--accent); }
  .dot { width: 8px; height: 8px; border-radius: 99px; background: var(--accent); }
  h1 { margin: 0; font: 600 28px/1.2 inherit; letter-spacing: -0.02em; }
  .lead { margin: 0; color: var(--sub); font-size: 15px; max-width: 64ch; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 14px; }
  .card { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 18px; display: grid; gap: 8px; }
  .metric-label { font-size: 12px; color: var(--sub); }
  .metric-val { font: 600 26px/1.1 inherit; letter-spacing: -0.02em; }
  .badge { display: inline-flex; align-items: center; gap: 6px; width: fit-content; padding: 3px 9px; border-radius: 99px; font: 500 12px/1.3 inherit; background: var(--muted); color: var(--sub); }
  .controls { display: flex; flex-wrap: wrap; gap: 8px; }
  button {
    font: 500 13px/1 inherit; padding: 8px 14px; border-radius: 8px; border: 1px solid var(--border);
    background: var(--surface); color: var(--ink); cursor: pointer; transition: background .15s;
  }
  button:hover { background: var(--muted); }
  button[data-active="true"] { background: var(--accent2); color: #fff; border-color: transparent; }
  .spec-box { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 20px; display: grid; gap: 12px; }
  .row { display: flex; justify-content: space-between; align-items: center; padding: 10px 0; border-top: 1px solid var(--border); gap: 12px; }
  .row:first-of-type { border-top: 0; padding-top: 0; }
  .code { font: 400 12px/1.5 ui-monospace, Menlo, monospace; padding: 12px 14px; border-radius: 10px; background: var(--muted); overflow-x: auto; }
  .quote { padding: 12px 14px; border-left: 3px solid var(--accent); background: var(--muted); border-radius: 0 10px 10px 0; font-size: 14px; }
</style>
</head>
<body>
  <div class="wrap">
    <div class="eyebrow"><span class="dot"></span>Reslope Artifact · ${esc(art.kind.toUpperCase())} · v${art.versions[0].number}${art.officialVersionId ? " · Official" : ""}</div>
    <h1>${esc(art.title)}</h1>
    <p class="lead">${esc(art.description)}</p>

    <div class="controls" id="tabs">
      <button type="button" data-tab="overview" data-active="true">Overview</button>
      <button type="button" data-tab="tokens">Surface &amp; Tokens</button>
      <button type="button" data-tab="checklist">Verification</button>
    </div>

    <div class="grid" id="panel-overview">
      <div class="card">
        <div class="metric-label">Versions published</div>
        <div class="metric-val">${art.versions.length}</div>
        <div class="badge">${art.officialVersionId ? "Official version marked" : "Latest active"}</div>
      </div>
      <div class="card">
        <div class="metric-label">Access level</div>
        <div class="metric-val" style="text-transform:capitalize">${esc(art.audience)}</div>
        <div class="badge">Author · ${esc(art.authorName)}</div>
      </div>
      <div class="card">
        <div class="metric-label">Canvas tint</div>
        <div class="metric-val" style="font-family:ui-monospace,monospace;font-size:20px">${esc(art.canvasColor)}</div>
        <div class="badge">Adaptive chrome sync</div>
      </div>
    </div>

    <div class="spec-box" id="panel-body">
      <strong>Key design note</strong>
      <div class="quote">Pinned shortcuts show 20px icons beside titles in the sidebar rail, keeping 8px corners so artifact marks stay distinct from circular people avatars.</div>
      <div class="row"><span>Sandbox isolation</span><span class="badge">Opaque origin · no cookies</span></div>
      <div class="row"><span>Reader theme sync</span><span class="badge">postMessage canvas + theme</span></div>
      <div class="row"><span>Contrast gate</span><span class="badge">WCAG AA (4.5:1 text / 3:1 edge)</span></div>
    </div>
  </div>
  <script>
    (function () {
      var FIELD = "__artifactCanvas";
      var root = document.documentElement;
      function rgb(c) {
        try {
          var ctx = document.createElement("canvas").getContext("2d");
          ctx.canvas.width = ctx.canvas.height = 1;
          ctx.fillStyle = c;
          ctx.fillRect(0, 0, 1, 1);
          var d = ctx.getImageData(0, 0, 1, 1).data;
          return "rgb(" + d[0] + ", " + d[1] + ", " + d[2] + ")";
        } catch { return "rgb(255, 255, 255)"; }
      }
      function sendColor() {
        var bg = getComputedStyle(document.body).backgroundColor || "${art.canvasColor}";
        var color = rgb(bg);
        try {
          var msg = {};
          msg[FIELD] = color;
          parent.postMessage(msg, "*");
          parent.postMessage({ type: "reslope:mock-edges", top: color, bottom: color }, "*");
        } catch {}
      }
      window.addEventListener("message", function (ev) {
        if (!ev.data || typeof ev.data !== "object") return;
        var theme = ev.data[FIELD];
        if ((theme === "light" || theme === "dark") && ${!isDarkCanvas ? "true" : "false"}) {
          root.dataset.theme = theme;
          sendColor();
        }
      });
      var panels = {
        overview: document.getElementById("panel-body").innerHTML,
        tokens: '<strong>Token bindings</strong><div class="code">--background: ' + '${esc(art.canvasColor)}' + '\\n--brand: #74e1db (oklch(83.5% 0.099 187))\\n--radius: 8px · --control-md: 32px</div>',
        checklist: '<strong>Interactive checks</strong><div class="row"><span>Anchored comments &amp; replies</span><span class="badge">Ready</span></div><div class="row"><span>Desktop strip color tinting</span><span class="badge">Active</span></div><div class="row"><span>Mobile ReaderGroup edge adaptation</span><span class="badge">Active</span></div>'
      };
      document.querySelectorAll("#tabs button").forEach(function (btn) {
        btn.addEventListener("click", function () {
          document.querySelectorAll("#tabs button").forEach(function (b) { b.dataset.active = "false"; });
          btn.dataset.active = "true";
          document.getElementById("panel-body").innerHTML = panels[btn.dataset.tab] || panels.overview;
        });
      });
      window.addEventListener("DOMContentLoaded", sendColor);
      window.addEventListener("load", sendColor);
      setTimeout(sendColor, 60);
    })();
  </script>
</body>
</html>`;
}

/** Writes the page and the pictures of each sample artifact. A sandboxed page and a picture can load no font,
 *  so `font` (a data address) puts one inside: the pictures for the site then look the same on every computer. */
export function writePreviews(out: string, font = "") {
  const face = font && `@font-face{font-family:Inter;font-weight:100 900;src:url(${font}) format("woff2")}`;
  for (const art of INITIAL_ARTIFACTS) {
    const dir = join(out, art.slug);
    mkdirSync(dir, { recursive: true });
    const arcade = ARCADE_GAMES.includes(art);
    const thumb = arcade
      ? readFileSync(join(import.meta.dirname, "games", `${art.slug}.svg`), "utf8").replace(">", `><style>${face}</style>`)
      : buildThumbSvg(art, face);
    writeFileSync(join(dir, "thumb.svg"), thumb);
    writeFileSync(join(dir, "icon.svg"), buildIconSvg(art));
    if (art.slug === "croissant-cup") {
      const varFace = face ? `${face}\n${face.replace("font-family:Inter;", "font-family:InterVariable;")}` : "";
      writeFileSync(join(dir, "index.html"), CROISSANT_HTML.replace("/*FACE_SLOT*/", varFace));
    } else if (art.slug === "neon-reaper") {
      writeFileSync(join(dir, "index.html"), GAME_HTML);
    } else if (arcade) {
      writeFileSync(join(dir, "index.html"), ARCADE_HTML
        .replaceAll("{{title}}", esc(art.title)).replace("{{slug}}", art.slug)
        .replace("{{color}}", art.canvasColor).replace("{{accent}}", art.accentHex)
        .replace("{{cover}}", () => thumb));
    } else {
      writeFileSync(join(dir, "index.html"), buildPreviewHtml(art, face));
    }
  }
}
