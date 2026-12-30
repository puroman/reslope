import type { ArtworkName, CoverMark, Illustration } from "../catalog/covers";
import type { Brush } from "./brush";
import { lettering } from "./brush";
import { landscape } from "./nature";
import { work } from "./work";
import { alternate } from "./alternate";

// Look only at the same short, reader-visible copy used to print the jacket.
// An explicit drawing always wins. Never replace a chart or list of supplied facts.
const subjects: [ArtworkName, RegExp][] = [
  ["wetland", /\b(wetlands?|marsh(es)?|reeds?|herons?|waterfowl|estuaries|estuary|mangroves?|dragonfl(y|ies)|water lil(y|ies)|frogs?|turtles?|ducks?|mallards?|cattails?)\b/],
  ["astronomy", /\b(spaceflight|cosmos|stellar|astronomy|galax(y|ies)|solar|lunar|planet\w*|saturn|mars|moon|stars?|orbit\w*|eclipse\w*)\b/],
  ["reef", /\b(coral|reefs?|fish|butterflyfish|jellyfish|fisheries|marine|underwater|ocean\w*|seabed|diving)\b/],
  ["blossom", /\b(gardens?|plants?|botan\w*|spring|poll\w*nation|orchids?|bees?|flowers?|floral|blossoms?|petals?)\b/],
  ["mountain", /\b(alpine|summits?|altitude|mountain\w*|hiking|glaciers?|valleys?|peaks?|ridge\w*|trails?|alps|trek\w*)\b/],
  ["transit", /\b(rail\w*|subway|metro|stations?|transit|trains?|commut\w*|bus|trams?)\b/],
  ["city", /\b(cit(y|ies)|urban|buildings?|architecture|skyline|housing|bridges?|downtown|streets?|districts?)\b/],
  ["sailing", /\b(porto|boats?|harbou?rs?|sail\w*|regatta|yachts?|ferries|coast\w*|tides?|voyage\w*|nautical)\b/],
  ["sound", /\b(waveforms?|sound\w*|audio|music\w*|melody|guitar|recordings?|albums?|podcasts?|acoustic\w*|vinyl|cassettes?)\b/],
  ["circuit", /\b(chips?|cpu|gpu|robot\w*|silicon|semiconductors?|circuits?|processors?|hardware|comput\w*|firmware)\b/],
  ["books", /\b(books?|handbooks?|bookshelf|reads?|reading|literature|libraries|library|publishing|essays?|novels?|bibliography)\b/],
  ["camera", /\b(photo(graph\w*|s)?|cameras?|portraits?|darkroom|cinema\w*|filmmaking|lenses|lens)\b/],
  ["coffee", /\b(coffees?|espresso|cappuccino|latte|barista|caf[eé]s?|tea|teapot|teas)\b/],
  ["navigation", /\b(directions?|navigation|compass|maps?|travel\w*|itinerar\w*|backpack\w*|expeditions?)\b/],
  ["finance", /\b(financ\w*|budgets?|funding|revenue|payroll|tax(es)?|spending|bills?|savings|invoices?|costs?|expenses?|prices?|pricing|money|refunds?)\b/],
  ["code", /\b(api|developer\w*|programming|software|code|coding|repository|sdk|cli|pull requests?|debug\w*|typescript|javascript|python|compiler\w*)\b/],
  ["calendar", /\b(calendars?|schedules?|scheduling|timetables?|dates?|deadlines?|bookings?|meetings?|events?|appointments?|reservations?)\b/],
  ["team", /\b(teams?|coworkers?|hiring|customers?|clients?|staff|interviews?|recruit\w*|candidates?|people|volunteers?|employees?|crm|rosters?)\b/],
  ["writing", /\b(reports?|writing|proposals?|copywriting|memos?|articles?|minutes|journals?|drafts?|newsletters?|letters?|briefs?|notes?)\b/],
];

export function subject(input: Illustration) {
  if (input.artwork) return input.artwork;
  if (input.series || input.facts && input.template !== "recipe") return;
  const topic = [input.headline, input.summary, ...(input.facts ?? [])].join(" ").toLowerCase();
  return subjects.find(([, pattern]) => pattern.test(topic))?.[0] ??
    (input.template === "research" || input.template === "generic" ? "abstract" : undefined);
}

// For a broad topic, vary the subject by artifact. A specific noun in the
// visible text takes priority until the author picks an illustration or edition.
const themes: Partial<Record<ArtworkName, RegExp[]>> = {
  wetland: [/\bherons?\b/, /\bdragonfl(y|ies)\b/, /\bwater lil(y|ies)\b/, /\bfrogs?\b/,
    /\b(reeds?|cattails?)\b/, /\b(ducks?|mallards?)\b/, /\b(fish|shoals?)\b/, /\bturtles?\b/],
  astronomy: [/\b(saturn|planets?|orbits?)\b/, /\beclipses?\b/],
  reef: [/\bbutterflyfish\b/, /\bjellyfish\b/],
  sound: [/\bvinyl\b/, /\bcassettes?\b/],
  city: [/\bskyline\b/, /\bbridges?\b/],
  coffee: [/\bespresso\b/, /\b(latte|cappuccino)\b/],
  navigation: [/\bcompass\b/, /\bmaps?\b/],
};

export function drawingEdition(input: Illustration, picture: Illustration["artwork"], seed: number) {
  if (input.edition !== undefined) return input.edition;
  const number = seed % 65536;
  const options = !input.artwork && typeof picture === "string" && themes[picture];
  if (!options) return number;
  const text = [input.headline, input.summary, ...(input.facts ?? [])].join(" ").toLowerCase();
  const i = options.findIndex(pattern => pattern.test(text));
  return i === -1 ? number : number - (number % options.length) + i;
}

/** A small print made for this artifact. Fit rotated corners to the safe area
 * as a group, preserving the drawing's aspect, whitespace and stacking order. */
function drawMarks(marks: CoverMark[], b: Brush) {
  const roles = new Map([["paper", b.ground], ["ink", b.ink], ["accent", b.accent], ["second", b.second]]);
  let scale = 1;
  for (const { x, y, w, h, angle = 0 } of marks) {
    const a = angle * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
    scale = Math.min(scale, 240 / (Math.abs(2 * x + w - 240) + w * c + h * s),
      120 / (Math.abs(2 * y + h - 120) + w * s + h * c));
  }
  for (const { x, y, w, h, fill, radius = 0, angle } of marks) {
    b.rect(120 + (x - 120) * scale, 60 + (y - 60) * scale, w * scale, h * scale, roles.get(fill) ?? fill,
      Math.min(radius, w / 2, h / 2) * scale, angle);
  }
}

function sailing({ rect, line, dot, ink, accent, second, ground, random }: Brush) {
  const x = 78 + random() * 85, horizon = 74 + 7 * random();
  const sun = x > 120 ? 39 + random() * 9 : 185 + random() * 12;
  dot(sun, 43, 25 + 8 * random(), accent);
  for (let i = 0; i < 5; i++) {
    const y = horizon + i * 9;
    line(6 + i * 3, y, 233 - i * 3, y, 4, ink);
    const glint = 22 + random() * 22;
    line(sun - glint / 2, y, sun + glint / 2, y, 4, second);
  }
  line(x, horizon - 64, x, horizon + 6, 4, ink);
  // Two opposing triangular sails, printed in tapered horizontal strokes.
  for (let i = 0; i < 12; i++) {
    const y = horizon - 62 + i * 5;
    rect(x + 5, y, 3 + i * 3.7, 5.5, ink);
    if (i >= 3) rect(x - 6 - (i - 2) * 4, y, (i - 2) * 4, 5.5, accent);
  }
  rect(x - 49, horizon + 3, 105, 16, ground, 8);
  rect(x - 44, horizon + 6, 96, 10, ink, 5);
  rect(x - 24, horizon + 6, 47, 4, second, 2);
}

function sound({ dot, line, ground, random, accent, ink, second }: Brush) {
  const phase = random() * 6, cycles = 1.25 + random() * 2;
  const left = random() < .5;
  const x = left ? 58 : 182;
  dot(x, 60, 54, ink);
  for (let i = 0; i < 4; i++) {
    dot(x, 60, 46 - i * 6, ground);
    dot(x, 60, 45 - i * 6, ink);
  }
  dot(x, 60, 20, accent);
  dot(x, 60, 5, ground);
  for (let i = 0; i < 19; i++) {
    const mid = (left ? 121 : 8) + i * 6;
    const h = 3 + 42 * Math.sin(Math.PI * i / 18) * (.35 + .65 * Math.abs(Math.sin(i / 18 * cycles * Math.PI + phase)));
    line(mid, 60 - h, mid, 60 + h, 4, h > 32 ? second : ink);
  }
}

function circuit({ rect, line, dot, ink, ground, accent, second, random }: Brush) {
  const x = 93 + random() * 54;
  for (const side of [1, -1]) {
    for (let i = -2; i <= 2; i++) {
      const y = 60 + 13 * i, end = 60 + 23 * i, turn = x + side * (48 + random() * 14), pin = x + side * (77 + random() * 8);
      const color = random() < .3 ? accent : ink;
      line(x + 30 * side, y, turn, y, 3, color);
      line(turn, y, pin, end, 3, color);
      dot(pin, end, 5, color);
      dot(pin, end, 2, ground);
    }
  }
  rect(x - 39, 21, 78, 78, ink, 12);
  rect(x - 32, 28, 64, 64, ground, 7);
  rect(x - 24, 36, 48, 48, accent, 5);
  rect(x - 21, 39, 19, 42, second, 3);
  dot(x + 11, 49, 5, ink);
}

function books({ rect, line, ground, ink, light, accent, second, random, edition }: Brush) {
  if (edition % 2) {
    const spine = 98 + random() * 44;
    for (const side of [-1, 1]) {
      const w = 75 + random() * 16, x = side === 1 ? spine + 2 : spine - 2 - w;
      const cover = side === -1 ? ink : accent;
      rect(x - 4, 21, w + 8, 87, cover, 6);
      rect(x, 16, w, 84, light, 4, side * -3);
      const lines = 4 + Math.floor(4 * random());
      for (let i = 0; i < lines; i++) {
        rect(x + 9, 30 + i * 9, (w - 18) * (.5 + .5 * random()), 3, "#28241e", 1.5, side * -3);
      }
    }
    rect(spine - 2, 19, 4, 89, ink, 2);
    rect(spine + 23, 12, 13, 40, second, 1);
    return;
  }
  const count = 3 + Math.floor(random() * 2);
  const h = 100 / count;
  for (let i = 0; i < count; i++) {
    const w = 130 + 61 * random(), x = (240 - w) / 2 + (random() - .5) * 36, y = 110 - h * (i + 1);
    const cover = [ink, accent, second, ink][i];
    const back = random() > .5;
    rect(x, y, w, h - 1, cover, 7);
    if (back) {
      rect(x + 9, y + 4, w - 7, h - 9, light, 4);
      line(x + 22, y + h / 2, x + w - 7, y + h / 2, 1.5, ink);
      rect(x + w - 38, y + 5, 13, h + 1, i % 2 ? ink : accent, 1);
    } else {
      for (const offset of [9, 15, w - 14]) rect(x + offset, y, 3, h - 1, ground);
      rect(x + w / 2 - 30, y + h / 2 - 3, 60, 6, lettering(cover), 3);
    }
  }
}

function transit({ random, line, dot, ground, ink, accent, second }: Brush) {
  const turn = 72 + random() * 44, stop = turn + 48;
  for (const [offset, color] of [[-9, accent], [9, ink]] as const) {
    line(10, 84 + offset, turn, 84 + offset, 10, color);
    line(turn, 84 + offset, stop, 36 + offset, 10, color);
    line(stop, 36 + offset, 230, 36 + offset, 10, color);
  }
  line(50, 14, 80, 14, 10, second);
  line(80, 14, 172, 106, 10, second);
  line(172, 106, 220, 106, 10, second);
  for (const [x, y] of [[31, 75], [turn, 93], [stop, 27], [203, 45], [50, 14], [205, 106]]) {
    dot(x, y, 10, ink);
    dot(x, y, 5, ground);
  }
  const x = (turn + 150) / 2;
  dot(x, x - 66, 17, ink);
  dot(x, x - 66, 11, ground);
}

function abstract({ random, rect, dot, line, ink, second, accent, ground, edition }: Brush) {
  const pick = edition % 8, phase = random() * Math.PI;
  if (pick === 0) {
    const turns = 1 + Math.floor(random() * 4);
    for (let i = 0; i < 16; i++) {
      const a = i * Math.PI / 16, x = 110 * Math.cos(a), y = 52 * Math.sin(a * turns + phase);
      line(120 + x, 60 + y, 120 - x, 60 - y, 2, ink);
      dot(120 + x, 60 + y, 6, ink);
      dot(120 - x, 60 - y, 6, accent);
    }
    dot(120, 60, 19, ground);
    dot(120, 60, 13, second);
  } else if (pick === 1) {
    const turns = 1 + random();
    for (let i = 0; i < 30; i++) {
      const angle = (i / 29 * turns + phase) * Math.PI;
      const h = 14 + Math.sin(angle) ** 2 * 87;
      rect(8 + i * 7.5, 60 - h / 2, 6, h, i < 14 ? ink : accent, 3, 7);
    }
  } else if (pick === 2) {
    for (let i = 0; i < 12; i++) {
      const angle = i / 12 * Math.PI + phase;
      const x = 120 + 61 * Math.cos(angle), y = 60 + 8 * Math.sin(angle);
      rect(x - 37, y - 36, 74, 72, [ink, accent, second][i % 3], 12, i * 7 + phase * 25);
    }
  } else if (pick === 3) {
    const bands = 7 + Math.floor(3 * random());
    for (let i = 0; i < bands; i++) {
      const r = 54 - i * 5, x = 98 + Math.sin(phase) * 47 - i * Math.sin(phase * 2) * 3;
      dot(x, 60, r, [accent, ground, ink, second][i % 4]);
    }
  } else if (pick === 4) {
    for (let i = 0; i < 9; i++) {
      const x = 27 + 23 * i;
      rect(x - 7, 13, 14, 94, [second, ink, accent][i % 3], 7, 28 * Math.cos(phase * 2 + i / 9));
      dot(x, 60 - 23 * Math.cos(phase + i), 5, ground);
    }
  } else if (pick === 5) {
    for (let i = 0; i < 5; i++) {
      const angle = Math.sin(i / 3 + phase) * 43;
      rect(32 + i * 30, 25, 56, 70, [ink, second, accent][i % 3], 8, angle);
      dot(60 + i * 30, 60, 13, ground);
    }
  } else if (pick === 6) {
    for (let i = 0; i < 22; i++) {
      const angle = phase + i * Math.PI / 11;
      line(120 + Math.sin(angle) * 24, 60 + Math.cos(angle) * 9,
        120 + Math.sin(angle + phase / 2) * 101, 60 + Math.cos(angle + phase / 2) * 51, 7, i % 2 ? accent : ink);
    }
  } else {
    for (let i = 0; i < 8; i++) for (let j = 0; j < 4; j++) {
      const x = 22 + i * 28, y = 18 + j * 28;
      const r = 5 + 8 * Math.sin(i * .4 + j * .5 + phase) ** 2;
      dot(x, y, r, random() < .2 ? accent : (i + j) % 3 ? ink : second);
    }
  }
}

export function illustrate(art: NonNullable<Illustration["artwork"]>, brush: Brush) {
  if (Array.isArray(art)) return drawMarks(art, brush);
  const other = alternate[art];
  if (other && brush.edition % 2) return other(brush);
  switch (art) {
    case "sailing": return sailing(brush);
    case "sound": return sound(brush);
    case "circuit": return circuit(brush);
    case "books": return books(brush);
    case "transit": return transit(brush);
    case "abstract": return abstract(brush);
    case "wetland": case "blossom": case "reef": case "astronomy": case "mountain": case "city":
      return landscape(art, brush);
    default: return work(art, brush);
  }
}
