import type { Brush } from "./brush";

export function landscape(name: "wetland" | "blossom" | "reef" | "astronomy" | "mountain" | "city", brush: Brush) {
  const { ground, ink, accent, second, light, dark, random } = brush;
  const between = (low: number, high: number) => low + (high - low) * random();

  // Reverse the entire print, including the slant of its cut shapes.
  const reverse = random() < .5;
  const across = (x: number) => reverse ? 240 - x : x;
  const rect = (x: number, y: number, w: number, h: number, color: string, radius = 0, angle = 0) =>
    brush.rect(reverse ? 240 - x - w : x, y, w, h, color, radius, reverse ? -angle : angle);
  const line = (x: number, y: number, u: number, v: number, width: number, color: string) =>
    brush.line(across(x), y, across(u), v, width, color);
  const dot = (x: number, y: number, r: number, color: string) => brush.dot(across(x), y, r, color);

  if (name === "wetland") {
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
    return;
  }

  if (name === "blossom") {
    // A flowering bough. The veins run along each leaf's own axis.
    const x = between(81, 101), y = between(46, 53);
    line(10, 108, x, 68, 9, ink);
    line(x, 68, 152, 65, 7, ink);
    line(152, 65, 225, 17, 5, ink);
    line(37, 94, 21, 53, 5, ink);
    line(115, 67, 145, 20, 4, ink);
    for (const [u, v, a, b] of [[31, 83, 14, 58], [38, 89, 46, 53], [58, 89, 88, 107],
      [133, 38, 130, 14], [132, 42, 162, 31], [191, 57, 222, 73]]) {
      line(u, v, a, b, 17, ink);
      line(u, v, u + (a - u) * .82, v + (b - v) * .82, 2, ground);
    }
    dot(21, 48, 8, second);
    dot(146, 17, 10, accent);
    const flower = (cx: number, cy: number, r: number, color: string, main = false) => {
      const count = main && random() < .5 ? 6 : 5, phase = between(-.6, .6);
      for (let i = 0; i < count; i++) {
        const angle = phase + i * Math.PI * 2 / count;
        const dx = Math.cos(angle) * r, dy = Math.sin(angle) * r;
        dot(cx + dx * .55, cy + dy * .55, r * .45, color);
      }
      dot(cx, cy, r * .3, dark);
      if (main) {
        for (let i = 0; i < count; i++) {
          const angle = phase + i * Math.PI * 2 / count;
          const dx = Math.cos(angle) * r * .53, dy = Math.sin(angle) * r * .53;
          line(cx, cy, cx + dx, cy + dy, 2, dark);
          dot(cx + dx, cy + dy, 3.5, dark);
        }
      }
      dot(cx, cy, r * .115, light);
    };
    flower(between(196, 206), between(32, 40), between(24, 29), accent);
    flower(between(150, 160), between(75, 83), between(29, 34), second);
    flower(x, y, between(38, 44), accent, true);
    return;
  }

  if (name === "reef") {
    // A striped butterflyfish with a forked tail, drifting over branching coral.
    const x = between(114, 128), y = between(50, 59), spread = between(18, 29);
    const belly = between(25, 31), sweep = between(-11, 8);
    for (const [base, side] of [[23, 1], [211, -1]]) {
      const top = between(56, 76), color = side > 0 ? second : ink;
      line(base, 110, base, top, 10, color);
      line(base, top + 21, base - side * 14, top + 12, 8, color);
      line(base - side * 14, top + 12, base - side * 14, top - 5, 8, color);
      line(base, 99, base + side * 19, 86, 9, color);
      line(base + side * 19, 86, base + side * 19, 73, 9, color);
      line(base + side * 19, 84, base + side * 31, 78, 6, color);
      line(base, top + 7, base + side * 9, top - 3, 6, color);
      line(base, 108, base - side * 13, 92, 7, color);
    }
    line(8, 113, 67, 113, 5, ink);
    line(152, 112, 232, 112, 6, second);
    line(83, 107, 127, 107, 3, ink);
    for (const sign of [-1, 1]) {
      line(x - 36, y, x - 61, y + sign * spread, 17, ink);
      line(x - 47, y, x - 60, y + sign * (spread - 8), 4, ground);
    }
    line(x - 20, y - 18, x + sweep, y - 35, 18, ink);
    line(x - 18, y + 19, x - 30, y + 34, 15, ink);
    rect(x - 46, y - belly, 97, 2 * belly, accent, belly);
    dot(x + 44, y + 4, 13, accent);
    const bands = random() < .5 ? [-24, 0, 24] : [-16, 15];
    for (const offset of bands) {
      const h = 2 * belly - (Math.abs(offset) > 20 ? 6 : 0);
      rect(x + offset - 7, y - h / 2, 14, h, dark, 7, -8);
      rect(x + offset - 3, y - h / 2 + 2, 5, h - 4, light, 3, -8);
    }
    line(x + 2, y + 4, x - 17, y + 15, 13, second);
    line(x + 1, y + 4, x - 13, y + 12, 2, dark);
    dot(x + 37, y - 6, 8, light);
    dot(x + 39, y - 6, 5, dark);
    dot(x + 40, y - 8, 1.5, light);
    line(x + 48, y + 8, x + 56, y + 6, 2.5, dark);
    for (const [u, v, size] of [[10, 3, 4], [24, -13, 7], [13, -30, 5]]) {
      const cx = x + 54 + u, cy = y + v;
      dot(cx, cy, size, ink);
      dot(cx, cy, size - 2, ground);
    }
    return;
  }

  if (name === "astronomy") {
    // Two passes around an inclined orbit put the planet between the halves.
    const x = between(112, 128), y = between(56, 64), r = between(36, 45);
    const tilt = between(-.4, -.22), c = Math.cos(tilt), s = Math.sin(tilt);
    const major = between(91, 103), minor = between(14, 23);
    const point = (u: number, v: number) => [x + c * u - s * v, y + s * u + c * v] as const;
    const arc = (side: number, width: number, color: string) => {
      const at = (i: number) => point(major * Math.cos(i * Math.PI / 10), side * minor * Math.sin(i * Math.PI / 10));
      for (let i = 0; i < 10; i++) {
        const [a, b] = at(i), [u, v] = at(i + 1);
        line(a, b, u, v, width, color);
      }
    };
    arc(-1, 7, ink);
    dot(x, y, r, accent);
    for (const [v, thickness] of [[-.62, .14], [-.36, .065], [-.12, .21], [.69, .08]]) {
      const w = Math.sqrt(1 - v * v) * r - thickness * r * .6;
      const [a, b] = point(-w, v * r), [u, t] = point(w, v * r);
      line(a, b, u, t, thickness * r, second);
    }
    const [a, b] = point(-r * .39, -r * .17);
    dot(a, b, 6, accent);
    arc(1, 13, ground);
    arc(1, 7, ink);
    const moon = between(28, 48);
    dot(moon, 24, 16, second);
    dot(moon - 4, 20, 5, ground);
    dot(moon + 4, 30, 3, ground);
    for (const [u, v, size] of [[77, 17, 6], [170, 105, 6], [213, 83, 10], [17, 65, 5]]) {
      line(u - size * .7, v, u + size * .7, v, 3, ink);
      line(u, v - size, u, v + size, 3, ink);
    }
    dot(195, 98, 3, accent);
    dot(55, 52, 2.5, ink);
    return;
  }

  if (name === "mountain") {
    // Diamond peaks, with the lower facets cut away at the shore.
    const x = between(103, 136), top = between(5, 14);
    const sun = between(43, 66);
    dot(sun, 33, between(23, 30), accent);
    line(9, 36, 46, 36, 4, ground);
    line(23, 46, 67, 46, 3, ground);
    const peak = (cx: number, cy: number, height: number, color: string) => {
      const side = height * Math.SQRT2;
      rect(cx - side / 2, cy + height - side / 2, side, side, color, 1, 45);
    };
    peak(x - 50, 32, 41, second);
    peak(x + 51, 24, 45, accent);
    peak(x + 51, 29, 11, ground);
    peak(x + 51, 37, 16, accent);
    peak(x, top, 52, ink);
    peak(x, top + 6, 18, ground);
    peak(x - 7, top + 20, 19, ink);
    peak(x + 10, top + 24, 16, ink);
    for (let i = 0; i < 3; i++) {
      const d = i * 9;
      line(x + 5, top + 21 + d, x + 39 - d, top + 55, 5, second);
    }
    rect(0, 72, 240, 48, ground);
    line(64, 74, 185, 74, 4, ink);
    for (const [base, height] of [[17, 38], [37, 58], [56, 30], [191, 38], [211, 65], [227, 32]]) {
      const h = height + between(-5, 5), y = 98 - h;
      const color = height > 50 ? ink : second;
      line(base, y + 4, base, 100, 4, color);
      for (let i = 0; i < 3; i++) peak(base, y + i * h * .19, 8 + i * 2.3, color);
    }
    line(5, 100, 75, 100, 6, ink);
    line(165, 100, 235, 100, 6, ink);
    for (let i = 0; i < 4; i++) {
      const half = 47 - 12 * i;
      line(x - half, 83 + 9 * i, x + half, 83 + 9 * i, 4, i % 2 ? second : accent);
    }
    return;
  }

  // A stepped tower above a riverside arcade.
  const spire = between(86, 146), high = between(15, 26);
  dot(spire < 116 ? 169 : 67, 42, between(30, 38), accent);
  for (const [x, width, roof] of [[8, 32, 54], [43, 35, 33], [80, 32, 42],
    [115, 32, 46], [150, 42, 35], [195, 36, 52]]) {
    const y = roof + between(-10, 11);
    rect(x, y, width, 92 - y, second);
    rect(x, y, 7, 92 - y, ink);
    if (random() < .65) rect(x + 4, y - 6, width * .45, 6, second);
    for (let i = 0; i < (roof > 50 ? 2 : 3); i++) rect(x + 12, y + 6 + i * 8, width - 17, 3, ground);
  }
  line(spire, 5, spire, high + 5, 4, ink);
  rect(spire - 8, high, 16, 22, ink);
  rect(spire - 16, high + 10, 32, 60, ink);
  rect(spire - 24, high + 22, 48, 66 - high, ink);
  for (const dx of [-13, -5, 3, 11]) {
    const y = high + (Math.abs(dx) > 8 ? 25 : 14);
    rect(spire + dx, y, 3, 79 - y, ground, 1);
  }
  rect(4, 83, 232, 5, ground);
  rect(4, 87, 232, 20, ink);
  for (let i = 0; i < 5; i++) dot(32 + i * 44, 106, 13, ground);
  rect(7, 111, 85, 4, accent, 2);
  rect(108, 111, 39, 4, second, 2);
  rect(175, 111, 54, 4, accent, 2);
}
