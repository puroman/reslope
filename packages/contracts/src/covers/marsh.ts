import { lettering, type Brush } from "./brush";

// Each study changes the viewpoint, from the water surface to the canopy.
// The edition selects the subject. The artifact seed varies the drawing itself.
function heron({ ground, ink, accent, second, random, rect, dot, line }: Brush) {
  const between = (low: number, high: number) => low + (high - low) * random();
  // A heron, one leg folded, in the bars of reflected sunset.
  const sun = between(65, 79), radius = between(30, 38);
  dot(sun, 43, radius, accent);
  for (let i = 0; i < 3; i++) rect(sun - 40, 54 + 9 * i, 80, 2 + 2 * i, ground);
  for (let i = 0; i < 4; i++) {
    const width = between(67, 79) - 13 * i;
    rect(sun - width / 2 + between(-6, 6), 81 + 9 * i, width, 5 - i * .6, accent, 3);
  }
  line(12, 76, 126, 76, 2, ink);
  line(174, 76, 228, 76, 2, ink);
  line(125, 101, 172, 101, 3, second);
  line(153, 109, 204, 109, 3, second);
  const x = between(136, 149), y = between(18, 29);
  line(x, 67, x, 100, 4, ink);
  line(x + 10, 68, x + 17, 81, 4, ink);
  line(x + 17, 81, x - 9, 92, 3, ink);
  line(x - 16, 63, x + 1, y + 14, 10, ink);
  line(x + 1, y + 14, x - 17, y, 8, ink);
  dot(x - 19, y, 9, ink);
  line(x - 26, y, x - 45, y + 2, 5, ink);
  line(x - 44, y + 2, x - 54, y + 3, 2, ink);
  dot(x - 21, y - 2, 2.4, ground);
  rect(x - 22, 49, 58, 26, ink, 13, -11);
  line(x + 9, 59, x + 47, 45, 9, ink);
  line(x - 6, 62, x + 27, 52, 6, ground);
  line(x + 4, 67, x + 22, 61, 2, ground);

  for (const [base, height] of [[15, 50], [28, 74], [42, 32], [203, 40], [216, 76], [228, 59]]) {
    const top = 103 - height + between(-7, 7), tip = base + between(-6, 6);
    const color = height > 45 ? ink : second;
    line(base, 106, tip, top, 3, color);
    line(tip, top, tip, top - between(9, 16), 7, color);
    line(base, 105, base + (base < 120 ? 10 : -10), top + 14, 5, color);
    if (height > 70) line(base, 105, base + (base < 120 ? -18 : 18), 66, 5, color);
  }
}

function dragonfly({ ink, ground, second, accent, dot, line, random }: Brush) {
  const x = 106 + random() * 28;
  for (const side of [-1, 1]) {
    // The lower, trailing wings are shorter and broader.
    for (const rear of [false, true]) {
      const tip = x + side * (rear ? 64 + random() * 8 : 84 + random() * 6);
      const y = rear ? 76 + random() * 13 : 17 + random() * 12;
      const base = rear ? 51 : 45, width = rear ? 34 : 27;
      const color = rear ? second : accent;
      line(x + side * 13, base, tip, y, width + 3, ink);
      line(x + side * 13, base, tip, y, width - 2, color);
      line(x, base, tip, y, 2.5, lettering(color));
      for (const t of [.5, .68, .86]) {
        const u = x + t * (tip - x), v = base + t * (y - base);
        line(u, v, u + side * 10, v + (rear ? -6 : 6), 2, lettering(color));
      }
    }
    dot(x + side * 7, 25, 8, ink);
    dot(x + side * 8, 23, 2.6, ground);
  }
  const curve = random() * 18 - 9;
  for (let i = 0; i < 7; i++) dot(x + curve * (i / 6) ** 2, 62 + 8 * i, 6.1 - i * .45, ink);
  line(x, 36, x, 53, 24, ink);
  line(x, 34, x, 50, 6, ground);
}

function lily({ rect, dot, line, random, ink, accent, second, ground }: Brush) {
  const x = 102 + 36 * random();
  for (const [u, v, r] of [[38, 60, 27], [202, 67, 27], [75, 90, 18]]) {
    dot(u, v, r, second);
    const a = random() * 2 - 1;
    line(u, v, u + r * Math.cos(a), v + r * Math.sin(a), r * .2, ground);
    dot(u - 6, v - 6, 4, ground);
  }
  for (let i = 0; i < 4; i++) {
    const w = 194 - 38 * i + random() * 20;
    rect(120 - w / 2 + random() * 9, 83 + 9 * i, w, i % 2 ? 3 : 5, ink, 2);
  }
  for (const i of [0, -1, 1, -2, 2, -3, 3]) {
    const theta = i * (.4 + random() * .055), length = 54 - Math.abs(i) * 3;
    const u = x + Math.sin(theta) * length, v = 75 - Math.cos(theta) * length;
    line(x, 75, u, v, 29, ink);
    line(x, 75, u, v, 23, i % 2 ? ground : accent);
  }
  dot(x, 74, 14, ink);
  dot(x, 74, 9, second);
}

function frog({ dot, line, rect, random, ink, accent, second, ground }: Brush) {
  const x = 100 + 40 * random(), look = random() * 11 - 5.5;
  line(12, 86, 228, 86, 3, ink);
  for (let i = 0; i < 3; i++) {
    const width = 135 - 38 * i + random() * 23;
    line(x - width / 2, 94 + 9 * i, x + width / 2, 94 + 9 * i, 4 - i, second);
  }
  rect(x - 72, 39, 144, 47, ink, 23);
  rect(x - 66, 44, 132, 35, accent, 17);
  const face = lettering(accent);
  for (const side of [-1, 1]) {
    const u = x + side * 37;
    dot(u, 35, 28, ink);
    dot(u, 35, 23, accent);
    dot(u, 35, 17, "#fff8e7");
    dot(u + look, 35, 10, "#191a1b");
    dot(u + look + 3, 31, 3, "#fff8e7");
    dot(x + side * 6, 52, 2.5, face);
    line(x, 70, x + side * 23, 69, 3, face);
    line(x + side * 23, 69, x + side * 38, 63, 3, face);
    dot(x + side * 51, 62, 8, second);
    for (let i = 0; i < 3; i++) {
      const px = x + side * (47 + i * 8);
      line(px + side * 3, 82, px, 88, 6, ink);
      dot(px, 89, 2, ground);
    }
  }
}

function reeds({ ink, ground, accent, second, line, dot, random }: Brush) {
  const x = 107 + random() * 26;
  dot(x, 56, 48, ink);
  dot(x + 15, 47, 41, ground);
  for (const [u, v, size] of [[109, 44, 13], [152, 26, 18], [166, 56, 11]]) {
    for (const side of [-1, 1]) {
      line(u, v, u + side * size * .55, v - size * .5, 4, accent);
      line(u + side * size * .55, v - size * .5, u + side * size, v - size * .44, 3, accent);
    }
  }
  for (let i = 0; i < 9; i++) {
    const u = 17 + i * 25, h = 20 + Math.abs(i - 4) * 12 + random() * 17;
    const top = u + random() * 15 - 9, color = [ink, accent, second][i % 3];
    line(u, 109, top, 109 - h, 3, color);
    line(top, 109 - h, top, 93 - h, 10, color);
    line(u, 108, u + (i % 2 ? -12 : 11), 114 - h * .6, 5, color);
  }
  line(6, 111, 234, 111, 5, ink);
}

function duck({ ink, accent, second, ground, rect, dot, line, random }: Brush) {
  const x = 110 + random() * 27;
  for (const [y, w] of [[89, 210], [99, 156], [109, 82]]) {
    const start = 120 - w / 2 + 14 * random() - 7;
    line(start, y, start + w, y, 5 - (y - 89) / 9, ink);
  }
  line(x + 35, 67, x + 79, 44, 16, ink);
  line(x + 39, 66, x + 80, 59, 11, ink);
  rect(x - 65, 43, 130, 46, second, 23);
  line(x - 27, 57, x + 39, 57, 23, ink);
  line(x - 11, 55, x + 28, 55, 5, ground);
  line(x - 42, 35, x - 42, 61, 37, ink);
  line(x - 60, 50, x - 25, 50, 5, ground);
  const y = 25 + random() * 6;
  dot(x - 47, y, 23, ink);
  dot(x - 52, y - 5, 5, ground);
  dot(x - 54, y - 5, 2, ink);
  line(x - 68, y + 6, x - 89, y + 9, 14, accent);
  line(x - 71, y + 9, x - 93, y + 12, 2, lettering(accent));
}

function shoal({ ink, ground, accent, second, line, dot, random }: Brush) {
  for (const [u, y, sign, color] of [[64, 27, -1, second], [80, 89, 1, ink], [175, 58, -1, accent]] as const) {
    const x = u + random() * 12 - 6, face = lettering(color);
    for (const i of [-1, 1]) line(x - sign * 26, y, x - sign * 49, y + i * 15, 14, color);
    line(x - 16, y, x + 16, y, 40, color);
    for (const shift of [-10, 0]) line(x + sign * shift, y - 12, x + sign * (shift - 4), y + 6, 3, face);
    dot(x + sign * 20, y - 2, 6, face);
    dot(x + sign * 20, y - 2, 2.5, color);
  }
  for (const [x, y] of [[10, 63], [25, 52], [133, 21], [151, 11], [185, 97], [208, 108]]) {
    const r = 4 + random() * 4;
    dot(x, y, r, ink);
    dot(x, y, r - 2, ground);
  }
}

function turtle({ ink, ground, accent, second, line, dot, rect, random }: Brush) {
  const x = 111 + 18 * random();
  for (const side of [-1, 1]) {
    const rise = 42 + random() * 8;
    line(x + 25, 60 + side * 22, x + 59, 60 + side * rise, 19, ink);
    line(x - 33, 60 + side * 15, x - 63, 60 + side * 36, 16, ink);
    line(x + 56, 60 + side * (rise - 1), x + 44, 60 + side * (rise - 10), 3, ground);
  }
  line(x - 85, 60, x + 85, 60, 7, ink);
  line(x + 58, 60, x + 86, 60, 34, ink);
  for (const s of [-1, 1]) dot(x + 87, 60 + s * 8, 3, ground);
  rect(x - 66, 12, 132, 96, ink, 48);
  rect(x - 61, 17, 122, 86, ground, 43);
  for (const sign of [-1, 1]) for (const j of [-1, 0, 1]) {
    dot(x + j * 32, 60 + sign * (j ? 21 : 24), 14, second);
  }
  for (const j of [-1, 0, 1]) {
    const u = x + j * 37;
    dot(u, 60, 20, ground);
    dot(u, 60, 17, accent);
    rect(u - 8, 52, 16, 16, lettering(accent), 3, 45);
  }
}

// Edition 27 is the heron used in the original agent example.
const studies = [frog, dragonfly, lily, heron, reeds, duck, shoal, turtle];
export function wetland(brush: Brush) {
  studies[brush.edition % studies.length](brush);
}
