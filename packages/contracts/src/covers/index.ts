import { drawingEdition, illustrate, subject } from "./artwork";
export { nextCoverColors } from "./brush";
import { contrast, lettering, printColors, printSeed, stream } from "./brush";
import { coverTypes, type CoverType, type Illustration } from "../catalog/covers";
export { artworkNames, type ArtworkName, type CoverMark, coverTypes, type CoverDetails, type CoverType, type Illustration } from "../catalog/covers";

/** A 384 × 240 print area. Native cards can crop the bottom 14.4 units.
 * Only geometry and plain text cross the boundary to the web and native renderers. */
export const coverNames = {
  generic: "Artifact", document: "Document", deck: "Slide deck", app: "App", dashboard: "Dashboard", report: "Report",
  research: "Research paper", recipe: "Recipe", todo: "To-do list", task: "Task", palette: "Palette", map: "Map",
} as const;

export function coverType(site: { kind: string; tags?: readonly string[]; documentFormat?: string }): CoverType {
  if (site.kind === "document" && (site.documentFormat === "pptx" || site.documentFormat === "ppt")) return "deck";
  const tag = Array.isArray(site.tags) ? site.tags.find(t => typeof t === "string" && t.startsWith("type:"))?.slice(5).toLowerCase().replace(/[-_ ]/g, "") : undefined;
  if (tag === "slides" || tag === "presentation" || tag === "slidedeck") return "deck";
  if (tag === "paper" || tag === "researchpaper") return "research";
  if (tag === "todolist" || tag === "checklist") return "todo";
  if (tag === "prototype") return "app";
  return coverTypes.find(type => type === tag) ?? (site.kind === "document" ? "document" : "generic");
}

/** Descriptions count code points, but cover fields and the editor count UTF-16
 * units. Use the same words for automatic artwork and the first saved copy. */
export function coverSummary(value?: string | null) {
  return value?.trim().slice(0, 220).replace(/[\ud800-\udbff]$/, "").trimEnd() || undefined;
}

/** Resolve the footer using the listing the reader can see. Never save a
 * snapshot of the description when just the artwork or palette changes. */
export function withCoverDescription(card: Illustration, description?: string | null): Illustration {
  if (!card.useDescription) return card;
  const { useDescription, ...rest } = card;
  return { ...rest, summary: coverSummary(description) };
}

type Input = Illustration & { headline: string };
type Shape = { x: number; y: number; width: number; height: number; color: string; radius: number; angle: number; compact?: boolean; shadow?: boolean };
type Label = { x: number; y: number; text: string; size: number; color: string; weight: number; spacing: number; width: number };
type Layer = Shape | Label;

// Approximate advance in em with room for fallback fonts. Keep grapheme clusters intact.
function advance(char: string) {
  if (/^[ilI.,'!| ]$/.test(char)) return .33;
  if (/^[MW@%wm]$/.test(char)) return .98;
  if (/^[A-Z]$/.test(char)) return .78;
  if (/^[\x20-\x7e]$/.test(char)) return .61;
  return 1.12;
}
const segmenter = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function" ? new Intl.Segmenter("en") : undefined;
const singleLine = (value: string) => value.replace(/[\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim();
function fit(value: string, width: number, max: number, min: number) {
  const line = singleLine(value);
  if (!line) return { size: min, text: "" };
  const parts = segmenter
    ? Array.from(segmenter.segment(line), part => part.segment) : Array.from(line);
  const em = parts.reduce((sum, part) => sum + advance(part), 0);
  if (em * min <= width) return { size: Math.min(max, Math.floor(width / em)), text: line };
  let left = width / min - 1, text = "";
  for (const part of parts) {
    left -= advance(part);
    if (left < 0) break;
    text += part;
  }
  return { size: min, text: text.trimEnd() + "…" };
}

/** Keep a short title large. Use a whole-word break on the taller paper covers only. */
function paperTitle(headline: string, width: number) {
  const text = singleLine(headline);
  const first = fit(text, width, 30, 18);
  if (text === first.text) return;
  const prefix = first.text.slice(0, -1);
  const cut = text[prefix.length] === " " ? prefix.length : prefix.lastIndexOf(" ");
  if (cut > 0) return [text.slice(0, cut), text.slice(cut + 1)];
}

export function coverDesign(input: Input, slug?: string, fallback?: string) {
  const { template, headline, facts = [], series, done } = input;
  const summary = coverSummary(input.summary);
  const seed = printSeed(input, slug), random = stream(seed);
  const colors = printColors(seed, input.colors);
  const { ground, ink: inkColor, accent, second, dark: ink, light: paper } = colors;
  const variant = Math.floor(random() * 3), tilt = random() < .5 ? 1 : -1;
  const brief = { ...input, summary };
  const picture = subject(brief);
  const edition = drawingEdition(brief, picture, seed);
  const layers: Layer[] = [];
  function rect(x: number, y: number, width: number, height: number, color: string, radius = 0, angle = 0, extras?: Pick<Shape, "compact" | "shadow">) {
    layers.push({ x, y, width, height, color, radius, angle, ...extras });
  }
  function dot(x: number, y: number, radius: number, color: string) {
    rect(x - radius, y - radius, 2 * radius, 2 * radius, color, radius);
  }
  function label(x: number, y: number, width: number, max: number, min: number, value: string, color = inkColor, bold = max > 26) {
    const { size, text } = fit(value, width, max, min);
    layers.push({ x, y, width, text, size, color, weight: bold ? 700 : 550, spacing: size * (bold ? -.06 : -.025) });
  }
  function line(x: number, y: number, endX: number, endY: number, thickness: number, color: string) {
    const w = Math.hypot(endX - x, endY - y) + thickness;
    rect((x + endX - w) / 2, (y + endY - thickness) / 2, w, thickness, color, thickness / 2, Math.atan2(endY - y, endX - x) * 180 / Math.PI);
  }

  if (picture) {
    // Center the shared illustration canvas at the print origin (192, 125).
    illustrate(picture, {
      ...colors, random, edition,
      rect: (x, y, w, h, color, radius, angle) => rect(x + 72, y + 65, w, h, color, radius, angle),
      dot: (x, y, radius, color) => dot(x + 72, y + 65, radius, color),
      line: (x, y, u, v, thickness, color) => line(x + 72, y + 65, u + 72, v + 65, thickness, color),
    });
  } else switch (template) {
    case "document": {
      const marked = Math.floor(random() * 4);
      for (let i = 0; i < 5; i++) {
        const width = i === 4 ? 50 + random() * 42 : 112 + random() * 42;
        if (i === marked) rect(105, 82 + i * 20, width + 12, 17, accent, 2, tilt * 2);
        rect(110, 88 + i * 20, width, 6, i === marked ? lettering(accent) : inkColor, 3);
      }
      break;
    }
    case "deck":
      rect(47, 85, 151, 82, accent, 6, -5 - 5 * random());
      rect(185, 85, 151, 82, second, 6, 5 + 5 * random());
      rect(114, 75, 156, 98, paper, 6);
      if (facts[0]) label(125, 135, 134, 36, 18, facts[0], ink);
      else {
        dot(192, 124, 35 + random() * 5, accent);
        line(182, 106, 207, 124, 8, lettering(accent));
        line(207, 124, 182, 142, 8, lettering(accent));
      }
      break;
    case "app":
    case "todo": {
      const list = template === "todo", count = facts.length || 3;
      const step = Math.min(39, 117 / count), spread = 72 + 48 * random();
      const radius = list ? 3 + 9 * random() : 13 + 6 * random();
      for (let i = 0; i < count; i++) {
        const x = list ? 24 : 26 + (tilt > 0 ? i : count - 1 - i) * spread / Math.max(count - 1, 1);
        const y = 125 - count * step / 2 + i * step, mid = y + (step - 4) / 2;
        const checked = i < (done ?? 0), dark = list ? checked : i === 0;
        const fill = dark ? inkColor : list || i % 2 ? accent : second;
        const color = lettering(fill);
        rect(x, y, list ? 336 : 210, step - 4, fill, radius);
        if (list) {
          rect(x + 12, mid - 9, 18, 18, color, 4);
          if (!checked) rect(x + 15, mid - 6, 12, 12, fill, 2);
          else {
            line(x + 16, mid, x + 20, mid + 4, 3, fill);
            line(x + 20, mid + 4, x + 26, mid - 5, 3, fill);
          }
        } else dot(x + 20, mid, 9, color);
        if (facts[i]) label(x + 41, mid + 7, list ? 282 : 155, 20, 15, facts[i], color);
        else rect(x + 42, mid - 3, 55 + random() * 92, 6, color, 3);
      }
      break;
    }
    case "dashboard":
      if (series) {
        const peak = Math.max(...series), step = 338 / series.length, weight = .76 + random() * .16;
        const labeled = series.length <= 8 && series.every(n => n >= peak * .22 && String(n).length <= 3) && peak > 0;
        // Never let a low-contrast swatch erase the tallest bar.
        const highlight = contrast(accent, ground) >= 3 ? accent : contrast(second, ground) >= 3 ? second : inkColor;
        if (!peak) label(166, 158, 70, 90, 44, "0");
        series.forEach((value, i) => {
          const height = peak ? value / peak * 108 : 0;
          const x = 23 + i * step, width = step * weight;
          const bar = value === peak ? highlight : inkColor;
          if (height) rect(x, 180 - height, width, height, bar, Math.min(3 + variant * 3, width / 2, height / 2));
          if (labeled)
            label(x + 4, 175, width - 6, 20, 15, String(value), lettering(bar));
        });
      } else {
        // A concentric instrument face, never a simulated time series or reading.
        const ticks = 19 + Math.floor(random() * 10);
        for (let i = 0; i <= ticks; i++) {
          const a = Math.PI * i / ticks;
          const x = Math.cos(a), y = Math.sin(a);
          line(192 + x * 116, 178 - y * 83, 192 + x * 152, 178 - y * 108, 6, i % 4 ? inkColor : accent);
        }
        dot(192, 154, 21 + random() * 8, accent);
        dot(192, 154, 14, ground);
      }
      break;
    case "report": {
      // A share is meaningful only for an explicit percentage. Keep currency,
      // growth deltas and counts as text, without inventing a denominator.
      const fact = facts[0]?.trim();
      const share = fact && /^\d{1,3}(?:\.\d+)?\s*%$/.test(fact) ? Number(fact.slice(0, -1)) / 100 : NaN;
      if (share >= 0 && share <= 1) {
        dot(81, 125, 58, inkColor + "40");
        // The same tangents draw the ring in SVG and in native views.
        const end = share * 2 * Math.PI, step = Math.PI / 16;
        for (let i = 0; i * step < end; i++) {
          const span = Math.min(step, end - i * step), a = i * step + span / 2;
          const w = 116 * Math.tan(span / 2) + 1;
          rect(81 + 44 * Math.sin(a) - w / 2, 111 - 44 * Math.cos(a), w, 28, inkColor, 0, a * 180 / Math.PI);
        }
        dot(81, 125, 30, ground);
      } else {
        rect(36, 78, 84, 105, accent, 5, -5 - 7 * random());
        rect(49, 69, 80, 105, inkColor, 5);
        for (const y of [98, 116, 134]) rect(61, y, y === 134 ? 31 : 54, 8, ground, 3);
      }
      if (fact) label(155, 151, 208, 80, 24, fact);
      for (let i = 0; i < 3; i++)
        rect(158, 82 + i * 35, i === 0 ? 202 : 97 + random() * 93, 18, i === 1 ? accent : inkColor, 5, 0, { compact: !!fact });
      break;
    }
    case "recipe":
      if (/lemon|orange|lime|citrus|grapefruit/i.test([headline, ...facts].join(" "))) {
        for (let i = 0; i < 3; i++) {
          const x = 106 + i * 86, y = i === 1 ? 116 : 125 + 10 * random(), pulp = i === variant ? accent : second;
          dot(x, y, 48, inkColor);
          dot(x, y, 45, pulp);
          dot(x, y, 39, paper);
          dot(x, y, 35, pulp);
          for (let j = 0; j < 4; j++) rect(x - 1.5, y - 37, 3, 74, paper, 1, 45 * j + 10 * i);
          dot(x, y, 6, paper);
        }
      } else {
        dot(192, 125, 58, inkColor);
        dot(192, 125, 52, paper);
        // A patterned dinner service. Vary the glaze and the rim, without inventing ingredients.
        const count = 9 + Math.floor(random() * 9), start = random() * 2 * Math.PI;
        dot(192, 125, 41, ink);
        dot(192, 125, 39, variant === 0 ? accent : variant === 1 ? second : ground);
        for (let i = 0; i < count; i++) {
          const a = start + i * 2 * Math.PI / count, x = 192 + Math.sin(a) * 46, y = 125 - Math.cos(a) * 46;
          rect(x - 2, y - 4, 4, 8, i % 2 && contrast(paper, accent) > 2 ? accent : ink, 2, a * 180 / Math.PI + tilt * 28);
        }
        for (let i = 0; i < 5; i++) {
          const a = start + i * 2 * Math.PI / 5;
          rect(186 + Math.sin(a) * 16, 113 - Math.cos(a) * 16, 12, 24, paper, 6, a * 180 / Math.PI + tilt * 26);
        }
        dot(192, 125, 7, ink);
        for (let i = 0; i < 4; i++) rect(80 + i * 8, 75, 5, 38, inkColor, 3);
        rect(80, 104, 29, 14, inkColor, 6);
        rect(90, 112, 9, 62, inkColor, 5);
        rect(286, 75, 10, 99, inkColor, 5);
        rect(278, 75, 18, 52, inkColor, 8);
      }
      break;
    case "task": {
      rect(85, 81, 219, 86, paper, 9);
      dot(137, 124, 28 + random() * 5, accent);
      dot(137, 124, 21, paper);
      const time = /^(2[0-3]|[01]?\d)(?::([0-5]\d))?\s*(?:am|pm)?$/i.exec(facts[0] ?? "");
      if (time && (time[2] || /[ap]m$/i.test(time[0]))) {
        const minutes = Number(time[2] ?? 0);
        const hand = (turn: number, length: number) => line(137, 124, 137 + length * Math.sin(turn * 2 * Math.PI), 124 - length * Math.cos(turn * 2 * Math.PI), 4, ink);
        hand(minutes / 60, 16);
        hand((Number(time[1]) + minutes / 60) / 12, 12);
      }
      if (facts[0]) label(178, 135, 114, 34, 16, facts[0], ink);
      else {
        rect(179, 111, 102, 8, ink, 4);
        rect(179, 132, 64, 8, ink, 4);
      }
      break;
    }
    case "palette":
      for (let i = 0; i < 6; i++) {
        const a = i * .42 - 1.05 + .05 * random();
        rect(164 + Math.sin(a) * 81, 113 - Math.cos(a) * 38, 56, 96, [ink, second, inkColor, paper, ground, accent][i], 5, a * 58);
      }
      break;
    case "map": {
      const route = [157, 132, 145, 108, 120, 80, 99].map(y => y + 22 * random() - 11);
      for (let i = 0; i < 6; i++) {
        const x = 12 + i * 60;
        for (let j = 1; j < 6; j++) line(x, route[i] + j * 5, x + 60, route[i + 1] + j * 5, .8, inkColor);
        line(x, route[i], x + 60, route[i + 1], 9, inkColor);
      }
      const stop = 3 + variant;
      dot(12 + stop * 60, route[stop], 12, ink);
      dot(12 + stop * 60, route[stop], 8, paper);
      // The diamond and round head meet at the first stop.
      const rim = contrast(accent, ground) < 2 ? inkColor : accent;
      rect(54, route[1] - 39, 36, 36, rim, 4, 45);
      dot(72, route[1] - 32, 23, rim);
      rect(56, route[1] - 37, 32, 32, accent, 4, 45);
      dot(72, route[1] - 32, 20, accent);
      dot(72, route[1] - 32, 9, lettering(accent));
      break;
    }
  }
  const art = layers.splice(0);
  const [width, height, radius, top] = {
    generic: [246, 164, 12, 37], document: [163, 204, 6, 12], deck: [283, 151, 8, 47],
    app: [199, 199, 39, 14], dashboard: [336, 160, 34, 33], report: [200, 192, 7, 20],
    research: [166, 205, 3, 12], recipe: [258, 167, 11, 39], todo: [224, 182, 8, 30],
    task: [262, 133, 12, 48], palette: [186, 183, 14, 24], map: [284, 164, 4, 33],
  }[template];
  const left = (384 - width) / 2 - (template === "task" ? 27 : 0);
  const right = left + width, bottom = top + height;
  const inset = template === "dashboard" ? 30 : template === "app" ? 22 : 15;
  const start = left + inset, room = width - 2 * inset;
  if (template === "deck") {
    rect(left + 1, top - 14, width, height, ink, 8, -5);
    rect(left, top - 6, width, height, accent, 8, 5);
  }
  if (template === "generic" || template === "recipe") {
    rect(left, top - 18, width * .44, 42, ground, 12);
    rect(left + 8, top - 9, width - 16, 46, inkColor, 6);
    rect(left + 8, top - 6, width - 16, 46, paper, 6);
    if (template === "recipe") {
      rect(right - 66, top - 20, 58, 28, accent, 6);
      rect(right - 124, top - 15, 58, 27, second, 6);
    }
  }
  if (template === "research" || template === "report") {
    rect(left - 2, top + 3, width, height, paper, 4, -5);
    rect(left + 2, top + 3, width, height, accent, 4, 4);
  }
  if (template === "palette") {
    rect(left - 22, top + 3, width, height, second, 12, -12);
    rect(left + 22, top + 3, width, height, accent, 12, 12);
  }
  if (template === "task") {
    rect(right + 3, top, 51, height, accent, 10);
    for (let i = 0; i < 13; i++) rect(right + 11, top + 14 + 8 * i, 34, i % 3 + 2, lettering(accent));
  }
  rect(left - 1, top - 1, width + 2, height + 2, inkColor === paper ? "#ffffff55" : "#10082220", radius + 1, 0, { shadow: true });
  rect(left, top, width, height, ground, radius);
  rect(left + radius, top, width - 2 * radius, 2.4, "#ffffff30");
  rect(left + radius, top, width - 2 * radius, 1.2, "#ffffff66");
  rect(left + 1, top + radius, 1.6, height - 2 * radius, "#ffffff29");
  rect(left + radius, bottom - 2, width - 2 * radius, 2, "#00000018");
  if (template === "document" || template === "report" || template === "research" || template === "generic") {
    rect(left + 4, top + 1, 2, height - 2, "#00000020");
    rect(left + 6, top + 1, 3, height - 2, "#ffffff20");
  }
  if (template === "document") rect(right - 25, top - 3, 15, 29, accent, 1);
  if (template === "research") {
    // Bent wire with an open return.
    const x = right - 25, wire = inkColor;
    line(x - 5, top + 10, x - 5, top - 2, 2.5, wire);
    line(x - 5, top - 2, x + 6, top - 2, 2.5, wire);
    line(x + 6, top - 2, x + 6, top + 23, 2.5, wire);
    line(x + 6, top + 23, x - 1, top + 23, 2.5, wire);
    line(x - 1, top + 23, x - 1, top + 7, 2.5, wire);
  }
  if (template === "todo") {
    rect(left + 4, top - 5, width - 8, 9, ink, 4);
    for (let i = 0; i < 9; i++) {
      const x = left + 24 + i * 22;
      dot(x, top + 8, 5, ink);
      rect(x - 3, top - 10, 6, 20, second, 3);
      rect(x - 2, top - 8, 2, 15, paper, 1);
    }
  }
  let titleY = top + (template === "todo" || template === "research" || template === "document" ? 49 : template === "app" ? 39 : 35);
  const rule = bottom - 30;
  const lines = template === "document" || template === "research" ? paperTitle(headline, room) : undefined;
  if (lines) {
    label(start, titleY, room, 20, 18, lines[0], inkColor, true);
    titleY += 21;
    label(start, titleY, room, 20, 18, lines[1], inkColor, true);
  } else label(start, titleY, room, 30, 18, headline);
  const center = (titleY + rule) / 2 + 2;
  const [artWidth, artHeight] = picture ? [240, 120] : {
    document: [176, 100], task: [230, 90], research: [282, 166], palette: [228, 145],
    dashboard: [340, 112], recipe: [278, 118], report: [338, 120], deck: [302, 110],
    app: [332, 116], todo: [336, 116], map: [370, 120], generic: [289, 144],
  }[template];
  const scale = Math.min((rule - titleY - 18) / artHeight, (width - 23) / artWidth);
  for (const item of art) {
    const x = left + width / 2 + (item.x - 192) * scale, y = center + (item.y - 125) * scale;
    if ("text" in item) layers.push({ ...item, x, y, width: item.width * scale, size: item.size * scale, spacing: item.spacing * scale });
    else layers.push({ ...item, x, y, width: item.width * scale, height: item.height * scale, radius: item.radius * scale });
  }
  rect(start, rule, room, 1, inkColor);
  label(start, rule + 19, room - 20, 15, 12, (template === "recipe" && facts.length ? facts.join(" · ") : summary) || fallback || coverNames[template]);
  line(right - inset - 10, rule + 18, right - inset, rule + 8, 1.4, inkColor);
  line(right - inset - 9, rule + 8, right - inset, rule + 8, 1.4, inkColor);
  line(right - inset, rule + 8, right - inset, rule + 17, 1.4, inkColor);
  return { layers, colors: { paper: ground, accent }, artwork: picture, art, nextEdition: (edition + 1) % 65536 };
}
