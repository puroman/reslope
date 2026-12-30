import { contrast, lettering, type Brush } from "./brush";

// All geometry lives on the same 240 × 120 artboard. Illustrations are decorative.
// Lists, charts and other real values have their own renderers.
function navigation({ random, ink, ground, accent, second, line, dot }: Brush) {
  const x = 94 + 52 * random(), bearing = .3 + random() * 1.03;
  for (const side of [1, -1]) for (let i = 0; i < 5; i++) {
    const y = 32 + i * 14, end = side === 1 ? 229 : 11;
    line(x, y, end, y - 12 * Math.cos(i / 2 + bearing), 2, second);
  }
  dot(x, 60, 58, ink);
  dot(x, 60, 53, ground);
  for (let i = 0; i < 16; i++) {
    const a = Math.PI * i / 8, len = i % 4 ? 45 : 39;
    line(x + 48 * Math.cos(a), 60 + 48 * Math.sin(a), x + len * Math.cos(a), 60 + len * Math.sin(a), 3, ink);
  }
  for (const side of [1, -1]) {
    for (let i = 0; i < 9; i++) {
      const r = side * (5 + i * 4.6);
      dot(x + Math.sin(bearing) * r, 60 - Math.cos(bearing) * r, 11 - i * 1.08, side === 1 ? accent : ink);
    }
  }
  dot(x, 60, 7, ink);
  dot(x, 60, 3, ground);
}

function writing({ rect, dot, line, ground, dark, light, ink, accent, second, random }: Brush) {
  const left = 18 + random() * 38;
  const shade = 4 + Math.floor(random() * 6);
  rect(left + 6, 13, 128, 105, ink, 6);
  rect(left, 6, 128, 105, light, 6);
  rect(left + 12, 17, 48 + 41 * random(), 9, dark, 1);
  for (let i = 0; i < shade; i++) {
    const w = 43 + 57 * random();
    const y = 36 + i * (62 / shade);
    if (i === 1) rect(left + 10, y - 3, w + 7, 10, second, 2);
    rect(left + 13, y, w, 3.5, i === 1 ? lettering(second) : dark, 1.75);
  }
  // A diagonal pencil with a lacquered barrel, the exposed wood and the graphite.
  const x = 105 + random() * 24, y = 97 + random() * 8;
  const dx = 81 + random() * 10, dy = -74 - random() * 9;
  for (let i = 0; i < 7; i++) dot(x + dx * .025 * i, y + dy * .025 * i, 2 + i * 1.7, i < 3 ? ink : "#e3b278");
  line(x + dx * .19, y + dy * .19, x + dx, y + dy, 25, ink);
  line(x + dx * .2, y + dy * .2, x + dx, y + dy, 20, accent);
  line(x + dx * .24 - 3, y + dy * .24 - 3, x + dx * .85 - 3, y + dy * .85 - 3, 3, light);
  line(x + dx * .9 - 7, y + dy * .9 - 8, x + dx * .9 + 7, y + dy * .9 + 8, 5, ink);
  dot(x + dx, y + dy, 6, ground);
}

function team({ rect, dot, line, ground, ink, accent, second, light, random }: Brush) {
  const lean = (random() - .5) * 14;
  for (const i of [0, 2, 1]) {
    const x = 46 + i * 74 + lean, y = i === 1 ? 34 + random() * 7 : 51 + 8 * random();
    const paper = [second, ink, accent][i], face = lettering(paper);
    const look = (random() - .5) * 13;
    rect(x - 38, y + 23, 76, 32, paper, 16);
    dot(x, y, 33, ground);
    dot(x, y, 29, paper);
    for (const d of [-9, 9]) {
      dot(x + d + look, y - 4, 4, face);
      if (i === 1) dot(x + d + look + 1, y - 5, 1.3, light);
    }
    const rise = 4 + 5 * random();
    line(x + look - 10, y + 7, x + look, y + 7 + rise, 3.5, face);
    line(x + look, y + 7 + rise, x + look + 10, y + 7, 3.5, face);
  }
}

function calendar({ rect, dot, random, ink, accent, dark, light, second }: Brush) {
  const x = 22 + 45 * random(), width = 151;
  rect(x + 6, 20, width, 98, ink, 9);
  rect(x, 14, width, 98, light, 9);
  rect(x, 14, width, 26, accent, 6);
  for (const off of [29, width - 29]) {
    dot(x + off, 27, 8, light);
    rect(x + off - 4, 2, 8, 29, dark, 4);
  }
  const pin = 2 + Math.floor(17 * random());
  const weekend = contrast(second, light) >= 3 ? second : contrast(accent, light) >= 3 ? accent : "#74635a";
  for (let i = 0; i < 21; i++) {
    const cx = x + 16 + i % 7 * 20, cy = 55 + Math.floor(i / 7) * 21;
    if (i === pin) {
      dot(cx, cy, 10, contrast(accent, light) < 2 ? dark : accent);
      dot(cx, cy, 8, accent);
    }
    dot(cx, cy, 4, i === pin ? lettering(accent) : i % 7 < 5 ? dark : weekend);
  }
}

function code({ rect, dot, line, random, ink, accent, second, light, dark }: Brush) {
  const x = 9 + 18 * random(), w = 192 + 12 * random();
  rect(x + 7, 14, w, 103, ink, 10);
  rect(x, 7, w, 103, dark, 10);
  for (const [i, color] of [accent, second, light].entries()) dot(x + 14 + i * 14, 19, 4, color);
  line(x + 1, 31, x + w - 1, 31, 2, light);
  const center = x + w / 2, gap = 31 + 15 * random();
  for (const sign of [-1, 1]) {
    line(center + sign * gap, 51, center + sign * (gap + 24), 70, 9, light);
    line(center + sign * gap, 89, center + sign * (gap + 24), 70, 9, light);
  }
  line(center - 11, 96, center + 11, 44, 13, light);
  line(center - 11, 96, center + 11, 44, 8, accent);
}


function finance({ rect, dot, line, random, accent, second, ink, ground }: Brush) {
  const x = 8 + 21 * random(), y = 13 + random() * 12, count = 3 + Math.floor(random() * 5);
  rect(x + 4, y + 6, 154, 82, ink, 7, -5);
  rect(x, y, 154, 82, second, 7);
  const tint = lettering(second);
  rect(x + 6, y + 6, 142, 70, tint, 5);
  rect(x + 9, y + 9, 136, 64, second, 5);
  for (const dx of [19, 135]) for (const dy of [19, 63]) dot(x + dx, y + dy, 6, tint);
  dot(x + 77, y + 41, 28, tint);
  dot(x + 77, y + 41, 24, second);
  rect(x + 67, y + 31, 20, 20, tint, 1, 45);
  const edge = 140 + random() * 24;
  for (let i = 0; i < count; i++) {
    const top = 102 - 11 * i, start = edge + 5 * random();
    rect(start, top, 60, 15, ink, 7);
    rect(start + 2, top + 1, 56, 9, accent, 4.5);
    line(start + 10, top + 5, start + 18, top + 5, 3, lettering(accent));
  }
  dot(edge - 14, 89, 28, ink);
  dot(edge - 14, 89, 24, accent);
  rect(edge - 22, 81, 16, 16, ground, 1, 45);
}

function camera({ rect, dot, line, ink, ground, accent, second, random }: Brush) {
  const x = 11 + random() * 32, y = 21 + 8 * random();
  const lens = x + 83 + random() * 29, size = 34 + 5 * random();
  rect(x + 20, y - 7, 31, 12, accent, 3);
  rect(lens - 31, y - 17, 62, 28, ink, 6);
  rect(x, y, 181, 88, ink, 12);
  rect(x + 5, y + 6, 171, 24, ground, 6);
  rect(x + 142, y + 11, 25, 14, ink, 3);
  rect(x + 10, y + 39, 37, 39, second, 6);
  for (let i = 0; i < 4; i++) line(x + 17 + i * 7, y + 45, x + 17 + i * 7, y + 72, 2, lettering(second));
  dot(x + 20, y + 18, 7, accent);
  dot(lens, y + 45, size + 4, ink);
  dot(lens, y + 45, size, ground);
  dot(lens, y + 45, size - 5, accent);
  dot(lens, y + 45, size - 13, ink);
  dot(lens + 8, y + 38, 7, ground);
  dot(lens - 7, y + 54, 3, second);
}

function coffee({ rect, dot, line, random, ink, ground, accent, second }: Brush) {
  const x = 34 + 37 * random(), y = 43 + random() * 7;
  rect(x + 98, y + 3, 55, 41, ink, 20);
  rect(x + 98, y + 10, 47, 26, ground, 13);
  rect(x, y, 121, 62, accent, 26);
  rect(x, y, 121, 29, accent, 5);
  rect(x + 4, y + 3, 113, 8, "#432929", 4);
  rect(x + 43, y + 18, 35, 36, second, 18);
  const symbol = lettering(second);
  dot(x + 56, y + 33, 6, symbol);
  dot(x + 65, y + 33, 6, symbol);
  rect(x + 54, y + 31, 13, 13, symbol, 1, 45);
  line(x - 14, 113, x + 135, 113, 8, ink);
  for (let i = 0; i < 3; i++) {
    const offset = 16 * random() - 8;
    let u = x + 32 + 27 * i, v = y - 7;
    for (let j = 0; j < 6; j++) {
      const end = x + 32 + 27 * i + 5 * Math.sin(j + offset);
      line(u, v, end, v - 5, 4, ink);
      u = end; v -= 5;
    }
  }
}

const sketches = { navigation, writing, team, calendar, code, finance, camera, coffee };
export function work(subject: keyof typeof sketches, brush: Brush) {
  sketches[subject](brush);
}
