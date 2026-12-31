/* Paints the slope: the two photos in this folder become four scenes, stroke by stroke.
   `bun website/scenes/paint.mts [scene ...]` writes the scenes beside them. It takes minutes, and only another look needs it. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch } from "../checks/browser.mts";

const here = import.meta.dirname, wanted = process.argv.slice(2);
const photo = (name: string) => "data:image/webp;base64," + readFileSync(join(here, name)).toString("base64");
/** `shadows` lets the colour of the sky into the dark places. `sky` and `land` are what dark, middle and light turn into, and `keep` is how much of the photo's own colour stays. */
const SCENES = {
  noon: { from: "slope-hero.webp", sky: ["#1b7fd0", "#6fbdf0", "#e9f6fb"], land: ["#0f5a37", "#4fae4c", "#e8ec7a"], keep: .3, stars: 0, shadows: false },
  dawn: { from: "slope-hero.webp", sky: ["#6c5fd4", "#f29bbd", "#ffe6c2"], land: ["#1d4a5a", "#5fa98c", "#ffd9a0"], keep: .18, stars: 0, shadows: false },
  dusk: { from: "slope-closing.webp", sky: ["#2b2f78", "#d8647a", "#ffcf7d"], land: ["#1a2a3c", "#5d6b3c", "#f0a75a"], keep: .3, stars: 0, shadows: true },
  night: { from: "slope-closing.webp", sky: ["#081a33", "#124a63", "#5fd3cb"], land: ["#04121f", "#0d3f46", "#58c9b4"], keep: .08, stars: 130, shadows: true },
};

const browser = await launch();
await Promise.all(Object.entries(SCENES).filter(([name]) => !wanted.length || wanted.includes(name)).map(async ([name, { from, ...scene }]) => {
  const page = await browser.newPage();
  page.setDefaultTimeout(0);
  const url = await page.evaluate(async ({ src, scene }) => {
    const W = 2400, H = 1350, image = new Image();
    image.src = src;
    await image.decode();
    const make = () => { const c = document.createElement("canvas"); c.width = W; c.height = H; return c.getContext("2d", { willReadFrequently: true })!; };
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647, between = (a: number, b: number) => a + (b - a) * random();
    const rgb = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16));
    const ramp = (stops: string[]) => { const [a, b, c] = stops.map(rgb); return (v: number) => v < .5 ? a.map((x, n) => x + (b[n] - x) * v * 2) : b.map((x, n) => x + (c[n] - x) * (v - .5) * 2); };
    const step = (a: number, b: number, v: number) => { const x = Math.max(0, Math.min(1, (v - a) / (b - a))); return x * x * (3 - 2 * x); };

    // The colours of the scene, over the light of the photo.
    const graded = make(), sky = ramp(scene.sky), land = ramp(scene.land);
    graded.drawImage(image, 0, 0, W, H);
    const pixels = graded.getImageData(0, 0, W, H), d = pixels.data;
    for (let i = 0; i < d.length; i += 4) {
      const y = Math.floor(i / 4 / W) / H, light = (d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11) / 255;
      // A dark place below the horizon is a shadow in the grass, and not a hole with sky in it.
      const green = Math.max(step(4, 34, d[i + 1] - d[i + 2]) * step(.34, .44, y), scene.shadows ? 0 : step(.46, .5, y) * (1 - step(.42, .6, light)));
      const s = sky(Math.min(1, Math.max(0, (light - .28) * 1.05 + y * .55))), l = land(Math.min(1, light * 1.55));
      for (let n = 0; n < 3; n++) { const to = s[n] * (1 - green) + l[n] * green; d[i + n] = to * (1 - scene.keep) + d[i + n] * scene.keep; }
    }
    graded.putImageData(pixels, 0, 0);

    const canvas = make();
    canvas.drawImage(graded.canvas, 0, 0);
    canvas.filter = "blur(40px)";
    canvas.drawImage(graded.canvas, 0, 0);
    canvas.filter = "none";
    canvas.lineCap = canvas.lineJoin = "round";
    for (const [radius, limit, most] of [[46, 0, 9], [24, 16, 9], [12, 22, 8], [6, 30, 7], [3, 44, 6]]) {
      const soft = make();
      soft.filter = `blur(${radius * .55}px)`;
      soft.drawImage(graded.canvas, 0, 0);
      const ref = soft.getImageData(0, 0, W, H).data, now = canvas.getImageData(0, 0, W, H).data;
      const lum = (x: number, y: number) => { const i = (Math.max(0, Math.min(H - 1, y | 0)) * W + Math.max(0, Math.min(W - 1, x | 0))) * 4; return ref[i] * .3 + ref[i + 1] * .59 + ref[i + 2] * .11; };
      const strokes: [number, number][] = [], grid = Math.max(3, radius * .85);
      for (let y = 0; y < H; y += grid) for (let x = 0; x < W; x += grid) {
        const px = Math.min(W - 1, x + between(0, grid)), py = Math.min(H - 1, y + between(0, grid)), i = ((py | 0) * W + (px | 0)) * 4;
        if (Math.abs(ref[i] - now[i]) + Math.abs(ref[i + 1] - now[i + 1]) + Math.abs(ref[i + 2] - now[i + 2]) >= limit) strokes.push([px, py]);
      }
      for (let n = strokes.length - 1; n > 0; n--) { const m = Math.floor(random() * (n + 1)); [strokes[n], strokes[m]] = [strokes[m], strokes[n]]; }
      for (const [x0, y0] of strokes) {
        const i = ((y0 | 0) * W + (x0 | 0)) * 4, shade = between(-11, 11), warm = between(-5, 5);
        const color = [ref[i] + shade + warm, ref[i + 1] + shade, ref[i + 2] + shade - warm];
        const points: [number, number][] = [[x0, y0]];
        let [x, y] = [x0, y0], dx = 1, dy = -.12;
        for (let k = 0; k < most; k++) {
          const gx = lum(x + radius, y) - lum(x - radius, y), gy = lum(x, y + radius) - lum(x, y - radius), size = Math.hypot(gx, gy);
          // Along the edges where there are any. The open sky runs like wind.
          const wind = Math.sin(x / 520 + y / 190) * .55 - .15;
          let tx = size > 5 ? -gy / size : Math.cos(wind), ty = size > 5 ? gx / size : Math.sin(wind);
          if (tx * dx + ty * dy < 0) { tx = -tx; ty = -ty; }
          dx = dx * .45 + tx * .55; dy = dy * .45 + ty * .55;
          x += dx * radius * 1.05; y += dy * radius * 1.05;
          points.push([x, y]);
        }
        const draw = (width: number, light: number, off: number, alpha: number) => {
          canvas.strokeStyle = `rgba(${color.map(v => Math.max(0, Math.min(255, v + light)) | 0).join()},${alpha})`;
          canvas.lineWidth = width;
          canvas.beginPath();
          points.forEach(([px, py], n) => n ? canvas.lineTo(px + off * .3, py + off) : canvas.moveTo(px + off * .3, py + off));
          canvas.stroke();
        };
        draw(radius * 1.7, 0, 0, .88);
        // The bristles.
        if (radius > 4) for (let b = 0; b < 4; b++) draw(radius * .16, between(-14, 17), between(-.7, .7) * radius, .4);
      }
    }
    for (let n = 0; n < scene.stars; n++) {
      const x = between(0, W), y = between(0, 1) ** 1.6 * H * .36, r = between(1.2, 4.2);
      canvas.fillStyle = `rgba(226,255,250,${between(.35, .95)})`;
      canvas.beginPath(); canvas.ellipse(x, y, r * 1.25, r, between(0, 3), 0, 7); canvas.fill();
    }
    return canvas.canvas.toDataURL("image/webp", .8);
  }, { src: photo(from), scene });
  const file = Buffer.from(url.split(",")[1], "base64");
  writeFileSync(join(here, name + ".webp"), file);
  console.log(name, Math.round(file.length / 1024) + " KB");
}));
await browser.close();
