import type { ArtworkName } from "../catalog/covers";
import { lettering, type Brush } from "./brush";

// Pair a subject with another viewpoint or object, e.g. a map
// and the compass for directions. These are illustrations, never measurements.
function map({ ink, ground, accent, second, line, rect, dot, random }: Brush) {
  const x = 21 + random() * 18;
  for (const i of [0, 1, 2]) {
    const u = x + i * 60, y = i === 1 ? 9 : 18;
    rect(u, y, 60, 92, [second, ink, second][i], 3);
    const color = i === 1 ? ground : lettering(second);
    for (let j = 0; j < 4; j++) {
      const v = y + 11 + j * 21;
      line(u + 5, v, u + 55, v + (i === 1 ? 7 : -7), 1.5, color);
    }
  }
  const mid = x + 65 + random() * 27;
  for (const c of [ground, accent]) {
    const weight = c === ground ? 14 : 8;
    line(x + 17, 84, mid, 84, weight, c);
    line(mid, 84, mid + 43, 41, weight, c);
    line(mid + 43, 41, x + 156, 41, weight, c);
  }
  for (const [u, y] of [[x + 17, 84], [x + 156, 41]]) {
    dot(u, y, 12, ink);
    dot(u, y, 7, ground);
    dot(u, y, 4, accent);
  }
}

function typewriter({ ink, light, dark, accent, line, rect, dot, random }: Brush) {
  const x = 108 + random() * 24;
  rect(x - 58, 3, 116, 55, light, 5);
  for (let i = 0; i < 3; i++) rect(x - 45, 12 + 9 * i, 46 + 43 * random(), 4, dark, 2);
  line(x - 83, 45, x + 83, 45, 11, ink);
  rect(x - 79, 47, 158, 53, accent, 8);
  rect(x - 90, 65, 180, 52, ink, 10);
  const tint = lettering(ink);
  for (let j = 0; j < 2; j++) for (let i = 0; i < 9 - j; i++) dot(x - 68 + 17 * i + 8 * j, 77 + j * 14, 5, tint);
  rect(x - 37, 103, 74, 7, tint, 4);
  rect(x - 12, 38, 24, 20, ink, 4);
}

function conversation({ rect, dot, random, accent, second, ink }: Brush) {
  const x = 5 + 16 * random(), y = 41 + 11 * random();
  for (const [u, v, color, flip] of [[x, 5, ink, false], [96 + x, y, accent, true]] as const) {
    const tint = lettering(color);
    rect(u + (flip ? 71 : 21), v + 38, 25, 25, color, 3, 45);
    rect(u, v, 118, 57, color, 23);
    if (flip) {
      for (const a of [-1, 1]) dot(u + 59 + a * 9, v + 23, 12, tint);
      rect(u + 47, v + 17, 24, 24, tint, 4, 45);
    } else for (let j = 0; j < 3; j++) dot(u + 32 + j * 23, v + 27, 7, j === 1 ? second : tint);
  }
}

function clock({ ink, second, accent, line, dot, light, dark, random }: Brush) {
  const x = 78 + random() * 84;
  for (const side of [-1, 1]) {
    dot(x + 43 * side, 24, 19, accent);
    line(x + 23 * side, 90, x + 44 * side, 112, 9, ink);
  }
  dot(x, 61, 55, ink);
  dot(x, 61, 49, light);
  for (let i = 0; i < 12; i++) {
    const t = i / 6 * Math.PI;
    dot(x + 42 * Math.cos(t), 61 + 42 * Math.sin(t), i % 3 ? 2 : 3, dark);
  }
  const t = .35 + random() * .63;
  line(x, 61, x + 34 * Math.cos(t), 61 - 34 * Math.sin(t), 7, dark);
  line(x, 61, x - 20, 49, 9, dark);
  line(x, 61, x - 5, 93, 3, second);
  dot(x, 61, 6, accent);
}

function branches({ ink, second, accent, line, dot, ground, random }: Brush) {
  const split = 46 + 33 * random(), merge = 159 + random() * 23;
  line(16, 91, 224, 91, 7, ink);
  line(split, 91, split + 40, 28, 7, accent);
  line(split + 40, 28, merge, 28, 7, accent);
  line(merge, 28, merge + 37, 91, 7, accent);
  for (const [x, y] of [[16, 91], [split, 91], [split + 40, 28], [merge, 28], [122, 91], [merge + 37, 91]]) {
    dot(x, y, 13, ink);
    dot(x, y, 8, ground);
    if (y === 28) dot(x, y, 5, second);
  }
}

function bank({ ink, accent, second, ground, dot, line, rect, random }: Brush) {
  const x = 99 + 42 * random();
  for (const d of [-1, 1]) line(x, 10, x + 80 * d, 40, 12, ink);
  rect(x - 91, 37, 182, 9, ink, 2);
  rect(x - 90, 102, 180, 10, ink, 2);
  for (let i = 0; i < 5; i++) {
    const u = x - 68 + i * 34;
    rect(u - 11, 48, 22, 51, i === 2 ? second : accent, 3);
    line(u - 6, 55, u - 6, 93, 3, ground);
  }
  dot(x, 28, 9, ink);
  dot(x, 28, 5, ground);
}

function instant({ rect, dot, line, random, ink, ground, accent, second, dark, light }: Brush) {
  const x = 71 + 37 * random();
  rect(x - 53, 12, 114, 99, ink, 14);
  rect(x - 47, 17, 102, 66, light, 9);
  for (let i = 0; i < 3; i++) rect(x - 42 + i * 8, 55, 8, 28, [second, accent, dark][i]);
  dot(x + 10, 51, 27, dark);
  dot(x + 10, 51, 20, accent);
  dot(x + 10, 51, 13, dark);
  dot(x + 5, 47, 5, light);
  rect(x - 36, 26, 18, 13, dark, 2);
  line(x - 30, 98, x + 30, 98, 4, ground);
  rect(x + 48, 24, 76, 88, light, 3, 9);
  rect(x + 56, 31, 62, 62, second, 1, 9);
  dot(x + 97, 49, 9, accent);
  line(x + 66, 78, x + 85, 64, 16, dark);
  line(x + 85, 64, x + 103, 82, 16, dark);
}

function latte({ ink, ground, light, accent, second, line, dot, random }: Brush) {
  const x = 94 + 38 * random(), brown = "#59362b";
  dot(x, 60, 58, second);
  dot(x, 60, 55, ground);
  line(x + 40, 60, x + 58, 60, 27, ink);
  dot(x, 60, 48, ink);
  dot(x, 60, 41, light);
  dot(x, 60, 37, brown);
  for (const d of [-1, 1]) for (let i = 0; i < 4; i++) {
    line(x, 40 + i * 12, x + d * (13 + 8 * Math.sin(i)), 34 + i * 10, 9 - i, light);
  }
  line(x, 49, x, 84, 3, light);
  for (const [u, y] of [[18, 43], [32, 72], [199, 91], [213, 33]]) {
    line(u - 5, y + 6, u + 5, y - 6, 19, accent);
    line(u - 5, y + 6, u + 5, y - 6, 2, lettering(accent));
  }
}

function jellyfish({ ink, accent, ground, second, dot, line, rect, random }: Brush) {
  const x = 87 + 62 * random();
  dot(x, 59, 54, accent);
  rect(x - 56, 59, 112, 57, ground);
  for (let i = -3; i <= 3; i++) {
    let u = x + i * 13;
    const phase = i + random(), length = 5 - Math.floor(Math.abs(i) / 2);
    for (let j = 0; j < length; j++) {
      const y = 58 + j * 11;
      const v = x + i * 14 + 6 * Math.sin(phase + j * 1.6);
      line(u, y, v, y + 11, 5, i % 2 ? ink : second);
      u = v;
    }
  }
  for (let i = -2; i <= 2; i++) dot(x + i * 21, 57, 11, accent);
  for (const d of [-1, 1]) dot(x + d * 19, 43, 5, lettering(accent));
  for (const [u, v, r] of [[27, 65, 10], [39, 41, 6], [211, 39, 11], [199, 18, 5]]) {
    dot(u, v, r, ink);
    dot(u, v, r - 2, ground);
  }
}

function eclipse({ ink, accent, ground, second, dot, line, random }: Brush) {
  const x = 90 + 60 * random(), phase = random() * .2;
  const r = 35 + 5 * random();
  for (let i = 0; i < 24; i++) {
    const a = Math.PI * i / 12 + phase;
    const u = Math.cos(a), v = Math.sin(a), end = i % 2 ? 50 : 57;
    line(x + u * (r + 4), 60 + v * (r + 4), x + u * end, 60 + v * end, 3, i % 2 ? second : ink);
  }
  dot(x, 60, r, accent);
  dot(x + r / 5, 56, r * .87, ink);
  dot(x + r / 5, 56, r * .79, ground);
  for (const [u, v] of [[21, 39], [43, 93], [201, 23], [218, 81]]) {
    line(u - 6, v, u + 6, v, 4, ink);
    line(u, v - 9, u, v + 9, 4, ink);
  }
}

function flower({ ink, second, ground, accent, line, dot, random }: Brush) {
  const x = 85 + random() * 70;
  const n = 9 + Math.floor(random() * 5);
  for (const side of [-1, 1]) {
    line(x + side * 45, 60, x + side * 72, 42, 22, second);
    line(x + side * 45, 60, x + side * 68, 44, 2, ground);
  }
  for (let i = 0; i < n; i++) {
    const a = 2 * Math.PI * i / n;
    const u = Math.cos(a), v = Math.sin(a);
    line(x + 18 * u, 60 + 18 * v, x + 46 * u, 60 + 46 * v, 24, accent);
    line(x + 22 * u, 60 + 22 * v, x + 37 * u, 60 + 37 * v, 2, lettering(accent));
  }
  dot(x, 60, 22, ink);
  for (let i = 0; i < 16; i++) {
    const r = Math.sqrt(i) * 4.2;
    dot(x + Math.cos(2.4 * i) * r, 60 + Math.sin(2.4 * i) * r, 2.7, ground);
  }
}

function bridge({ ink, accent, ground, second, rect, line, dot, random }: Brush) {
  const left = 42 + random() * 30, right = 240 - left;
  dot(120, 55, 29 + 11 * random(), accent);
  for (const x of [left, right]) {
    rect(x - 7, 7, 14, 98, ink, 3);
    rect(x - 2, 17, 4, 51, ground, 2);
    line(x, 16, x < 120 ? 8 : 232, 74, 3, ink);
  }
  const height = (i: number) => 17 + Math.sin(Math.PI * i / 12) * 40;
  const step = (right - left) / 12;
  for (let i = 0; i < 12; i++) {
    const x = left + step * i;
    line(x, height(i), x + step, height(i + 1), 4, ink);
    if (i) line(x, height(i), x, 78, 2, ink);
  }
  rect(5, 76, 230, 10, ink, 3);
  for (let i = 0; i < 3; i++) {
    const w = 181 - i * 47 + 19 * random();
    line(120 - w / 2, 94 + i * 9, 120 + w / 2, 94 + i * 9, 4, second);
  }
}

function peaks({ ink, ground, second, accent, line, dot, random }: Brush) {
  const x = 76 + random() * 88;
  dot(x < 120 ? 181 : 59, 44, 33, accent);
  for (let i = 0; i < 16; i++) {
    const y = 12 + 6 * i;
    const w = 2 + 4.3 * i;
    line(x - w, y, x + w, y, 7, i < 4 ? ink : second);
    if (i >= 4) line(x + w * .3, y, x + w, y, 7, ink);
  }
  for (const u of [28, 51, 186, 210]) {
    const h = 16 + random() * 34;
    line(u, 76, u, 112, 6, ink);
    for (let i = 0; i < 3; i++) {
      const y = 97 - h + i * h * .32, dx = 8 + 4 * i;
      line(u, y, u - dx, y + 14, 7, ink);
      line(u, y, u + dx, y + 14, 7, ink);
    }
  }
  line(8, 109, 232, 109, 4, ground);
  line(8, 114, 232, 114, 4, ink);
}

function regatta({ rect, dot, line, accent, second, ink, ground, random }: Brush) {
  const x = 93 + 53 * random();
  for (const [u, y, size, color] of [[39, 85, 42, second], [197, 79, 49, ink], [x, 99, 84, accent]] as const) {
    line(u, y - size, u, y, 3, ink);
    for (let i = 0; i < 12; i++) {
      const h = size / 13, w = size * (i + 1) / 20;
      rect(u - w - 3, y - size + i * h, w, h + .5, color);
    }
    line(u - size * .57, y, u + size * .39, y, 13, ground);
    line(u - size * .57, y, u + size * .39, y, 8, ink);
    dot(u, y - size, 4, color);
  }
  line(19, 112, 221, 112, 4, second);
}

function cassette({ ink, ground, light, dark, accent, second, line, rect, dot, random }: Brush) {
  const x = 18 + random() * 28;
  rect(x + 5, 14, 170, 105, ink, 9);
  rect(x, 6, 170, 105, accent, 9);
  rect(x + 8, 14, 154, 75, light, 6);
  for (let i = 0; i < 3; i++) rect(x + 8, 34 + 12 * i, 154, 12, [accent, second, dark][i]);
  line(x + 26, 24, x + 121, 24, 4, dark);
  rect(x + 31, 38, 108, 42, dark, 21);
  rect(x + 73, 52, 24, 14, ground, 3);
  for (const dx of [53, 117]) {
    dot(x + dx, 59, 15, light);
    for (let i = 0; i < 6; i++) dot(x + dx + 9 * Math.cos(Math.PI * i / 3), 59 + 9 * Math.sin(Math.PI * i / 3), 3, dark);
    dot(x + dx, 59, 5, dark);
  }
  for (const dx of [38, 132]) dot(x + dx, 100, 6, lettering(accent));
}

function board({ accent, ink, ground, second, rect, dot, line, random }: Brush) {
  const x = 12 + random() * 22;
  rect(x, 7, 192, 106, ink, 8);
  rect(x + 6, 13, 180, 94, ground, 6);
  for (let j = 0; j < 4; j++) {
    const y = 26 + j * 21;
    dot(x + 20, y, 5, ink);
    line(x + 20, y, x + 100, y, 3, ink);
    line(x + 100, y, x + 114, y + 7, 3, ink);
    line(x + 114, y + 7, x + 172, y + 7, 3, ink);
    dot(x + 172, y + 7, 5, ink);
    rect(x + (j % 2 ? 122 : 136), y + 1, 21, 12, second, 3);
    for (const side of [38, 88]) rect(x + side, y - 4, 20, 8, ink, 2);
  }
  rect(x + 49, 16, 47, 84, accent, 5);
  dot(x + 61, 28, 5, lettering(accent));
}

function tram({ rect, line, dot, random, ink, accent, ground, second }: Brush) {
  const x = 82 + 76 * random();
  for (const side of [-1, 1]) {
    line(x + 24 * side, 90, x + 72 * side, 115, 5, ink);
    line(x, 25, x + 20 * side, 6, 4, ink);
    line(120 + 68 * side, 44, 120 + 111 * side, 25, 2, second);
    line(120 + 73 * side, 78, 120 + 111 * side, 87, 2, second);
  }
  rect(x - 53, 21, 106, 78, ink, 18);
  rect(x - 48, 26, 96, 68, accent, 15);
  const trim = lettering(accent);
  line(x - 15, 33, x + 15, 33, 5, trim);
  for (const side of [-1, 1]) {
    rect(x + (side === 1 ? 2 : -41), 40, 39, 30, trim, 4);
    dot(x + 32 * side, 82, 8, trim);
    dot(x + 32 * side, 82, 5, ground);
  }
}

export const alternate: Partial<Record<ArtworkName, (b: Brush) => void>> = {
  navigation: map, writing: typewriter, team: conversation, calendar: clock, code: branches,
  finance: bank, camera: instant, coffee: latte, reef: jellyfish, astronomy: eclipse, blossom: flower,
  city: bridge, mountain: peaks, sailing: regatta, sound: cassette, circuit: board, transit: tram,
};
