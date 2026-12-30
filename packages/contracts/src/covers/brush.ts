import type { Illustration } from "../catalog/covers";

export interface Brush {
  rect(x: number, y: number, width: number, height: number, color: string, radius?: number, angle?: number): void;
  dot(x: number, y: number, radius: number, color: string): void;
  line(x: number, y: number, endX: number, endY: number, thickness: number, color: string): void;
  edition: number;
  random(): number;
  ground: string; ink: string; accent: string; second: string; light: string; dark: string;
}

/** Stable across runtimes. Keep color choices on a separate stream so changing
 * the inks never changes the drawing. An explicit edition is portable. */
export function printSeed(input: Illustration, slug?: string) {
  const key = input.edition === undefined
    ? slug || JSON.stringify([input.headline, input.summary, input.facts, input.series, input.done])
    : "edition:" + input.edition;
  return hash(key);
}

function hash(key: string) {
  let value = 2166136261;
  for (let i = 0; i < key.length; i++) value = Math.imul(value ^ key.charCodeAt(i), 16777619);
  return value >>> 0;
}

export function stream(seed: number) {
  return () => {
    seed = (seed + 0x9e3779b9) >>> 0;
    let v = Math.imul(seed ^ (seed >>> 16), 0x21f0aaad);
    v = Math.imul(v ^ (v >>> 15), 0x735a2d97);
    return ((v ^ (v >>> 15)) >>> 0) / 4294967296;
  };
}

// Starting inks, not fixed combinations. Related shades span lights, midtones and darks.
const papers = [
  "#ffeccc", "#fbd1bd", "#ffd445", "#fe7047", "#fca1bf", "#eced8b",
  "#cdf4b2", "#a4ebe3", "#abcffe", "#cbc5ff", "#4662ee", "#045748",
  "#164491", "#7b2552", "#362750", "#18393c",
];
const pigments = ["#f8bb2e", "#ff5827", "#fa8fbb", "#dbff7b", "#7ff5dc", "#08795d", "#3042d8", "#bba2ff", "#6e245c"];
const dark = "#191a1b", light = "#fff8e7";
const channel = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16);
function mix(a: string, b: string, ratio: number) {
  return "#" + [1, 3, 5].map(i => Math.round(channel(a, i) * (1 - ratio) + channel(b, i) * ratio).toString(16).padStart(2, "0")).join("");
}

function luminance(hex: string) {
  const linear = (v: number) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
  return .2126 * linear(channel(hex, 1) / 255) + .7152 * linear(channel(hex, 3) / 255) + .0722 * linear(channel(hex, 5) / 255);
}

export function contrast(a: string, b: string) {
  const x = luminance(a) + .05, y = luminance(b) + .05;
  return Math.max(x / y, y / x);
}

export function lettering(paper: string) {
  if (contrast(paper, dark) >= 4.5) return dark;
  if (contrast(paper, light) >= 4.5) return light;
  return contrast(paper, "#000000") >= 4.5 ? "#000000" : "#ffffff";
}

export function printColors(seed: number, colors?: Illustration["colors"]) {
  const random = stream(seed ^ 0xa13de038);
  const pick = (from: string[]) => from[Math.floor(random() * from.length)];
  // Keep adjacent IDs away from the same base stock, then tint the paper independently.
  const stock = papers[(seed + (seed >>> 16)) % papers.length];
  const ground = colors?.paper ?? mix(mix(stock, pick(papers), random() * .17), pick(pigments), random() * .085);
  const ink = lettering(ground);
  const contrasting = (other: string, choose: (from: string[]) => string) => {
    const choices = pigments.filter(p => contrast(p, ground) > 1.9 && contrast(p, other) > 1.45);
    return choices.length ? choose(choices) : ink;
  };
  const accent = colors?.accent ?? contrasting(ink, pick);
  // A saved palette must reproduce the third ink even on a different drawing.
  const second = contrasting(accent, choices => choices[hash((ground + accent).toLowerCase()) % choices.length]);
  return { ground, ink, accent, second, light, dark };
}

/** Make New colors a visible change even if its starting paper is the current one. */
export function nextCoverColors(current: NonNullable<Illustration["colors"]>, seed: number) {
  let best = current, distance = -1;
  for (let i = 0; i < papers.length; i++) {
    const { ground: paper, accent } = printColors(seed + i);
    const change = Math.hypot(...[1, 3, 5].map(k => channel(current.paper, k) - channel(paper, k)));
    if (change > distance && accent !== current.accent.toLowerCase()) {
      distance = change;
      best = { paper, accent };
      if (distance >= 108) break;
    }
  }
  return best;
}
