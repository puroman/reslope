import identity from "./identity.json" with { type: "json" };
import { markColor } from "./look.mjs";

export function instanceIcons({ mark, color = identity.color, displayName = identity.name }) {
  return drawings({ ...identity, name: displayName, mark, color: markColor(color) });
}

/** The drawings with the installation's mark, as SVG. `scripts/brand-assets.mjs` writes them to files. */
const TILE = "#18171a";
const TILE_DARK_MODE = "#2b2a2e"; // the tile on a dark browser tab, lifted so its edge still reads
const TILE_PHONE = "#ffffff"; // a phone's home screen, like the light glass icon in apps/mobile/assets/Reslope.icon
const DOTS_PHONE = "#dfe0e5"; // the dotted canvas of the library, behind the mark on a phone
const TEXT = "#f3f1ee";
const TEXT_MUTED = "#a9a5a0";
const GLYPH = 0.6; // sparkle box as a share of the tile edge
const GLYPH_SMALL = 0.72; // optical size for the favicon and the 16–48px icons, where 0.6 reads as a speck
const SCALE_ANDROID = 0.7; // the phone icon inside the Android picture. Every corner of the mark stays in the circle that no shape touches
const GLASS_SHAPES = "M8.94 1L21.7 5.64L17.06 18.4L4.3 13.76ZM9.56 15.99L21.7 8.98L21.7 23ZM2.3 12.6a6.15 6.15 0 1 1 12.3 0a6.15 6.15 0 1 1-12.3 0Z"; // the square, the triangle and the circle in Reslope.icon
const RADIUS = 0.25; // tile corner radius as a share of the tile edge

export function drawings({ name, mark, color, badgeWidth, dots }) {
  const label = name.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const parts = typeof mark === "string" ? [{ path: mark, color }] : mark;
  const sparkle = (x, y, size, fill) => `<g transform="translate(${x} ${y}) scale(${size / 24})">${parts.map(part => `<path fill="${fill ?? part.color}" d="${part.path}"/>`).join("")}</g>`;
  const tile = (x, y, size, { radius = size * RADIUS, fill = TILE, glyph = GLYPH } = {}) => `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${radius}" fill="${fill}"/>
  ${sparkle(x + (size * (1 - glyph)) / 2, y + (size * (1 - glyph)) / 2, size * glyph)}`;
  const square = (size, options) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${tile(0, 0, size, options)}</svg>`;

  const picture = (size, inside) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${inside}</svg>`;
  /** A phone's icon with everything where Reslope.icon has it: the dots, and the mark a little left of the middle, where it looks centered. */
  const phoneMark = fill => sparkle(165, 179.4, 672, fill);
  const phoneDots = places => `<g fill="${DOTS_PHONE}">${places.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join("")}</g>`;
  const phone = size => picture(size, `<g transform="scale(${size / 1024})"><rect width="1024" height="1024" fill="${TILE_PHONE}"/>${phoneDots(dots)}${phoneMark()}</g>`);
  /** The mark alone, without a tile. */
  const bare = size => picture(size, sparkle(0, 0, size));
  // Android cuts its own shape out of the picture and shows at least a circle two thirds wide, so the phone icon is drawn smaller. Only dots that no shape cuts stay.
  const inAndroid = (size, inside) => picture(size, `<g transform="translate(${size / 2} ${size / 2}) scale(${size / 1024 * SCALE_ANDROID}) translate(-512 -512)">${inside}</g>`);
  const android = (size, fill) => inAndroid(size, phoneMark(fill));
  /** The same place and size as `android`, with the shapes cut out of a picture of the layered icon. The outlines are those in Reslope.icon, without the gaps of the flat mark. */
  const androidGlass = (size, icon) => inAndroid(size, `<clipPath id="shapes"><path transform="translate(165 179.4) scale(28)" d="${GLASS_SHAPES}"/></clipPath><image width="1024" height="1024" clip-path="url(#shapes)" href="data:image/png;base64,${icon.toString("base64")}"/>`);
  const androidCanvas = size => inAndroid(size, phoneDots(dots.filter(([x, y, r]) => (Math.hypot(x - 512, y - 512) + r) * SCALE_ANDROID < 1024 / 3 - 8)));
  // In a browser tab every pixel counts, and a mark with its own colors reads on light and dark tabs. One color needs the tile behind it.
  const small = size => typeof mark === "string" ? square(size, { glyph: GLYPH_SMALL }) : bare(size);

  const iconSvg = typeof mark === "string" ? `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
  <style>.tile{fill:${TILE}}@media (prefers-color-scheme:dark){.tile{fill:${TILE_DARK_MODE}}}</style>
  <rect class="tile" width="32" height="32" rx="${32 * RADIUS}"/>
  ${sparkle((32 * (1 - GLYPH_SMALL)) / 2, (32 * (1 - GLYPH_SMALL)) / 2, 32 * GLYPH_SMALL)}
</svg>
` : small(32) + "\n";

  const social = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="${TILE}"/>
  ${tile(96, 96, 128, { fill: TILE_DARK_MODE })}
  <text x="96" y="468" font-family="Inter" font-weight="600" font-size="104" letter-spacing="-2.6" fill="${TEXT}">${label}</text>
  <text x="96" y="534" font-family="Inter" font-weight="500" font-size="32" fill="${TEXT_MUTED}">Shared home for your agents’ pages, reports and documents</text>
</svg>`;

  const BADGE_W = badgeWidth, BADGE_H = 64;
  const badge = `<svg xmlns="http://www.w3.org/2000/svg" width="${BADGE_W + 16}" height="${BADGE_H + 16}" viewBox="0 0 ${BADGE_W + 16} ${BADGE_H + 16}">
  <defs><filter id="s" x="-20%" y="-40%" width="140%" height="180%"><feDropShadow dx="0" dy="2" stdDeviation="4" flood-color="#000" flood-opacity=".18"/></filter></defs>
  <rect x="8" y="6" width="${BADGE_W}" height="${BADGE_H}" rx="16" fill="${TILE}" filter="url(#s)"/>
  ${sparkle(8 + 18, 6 + 14, 36)}
  <text x="${8 + 66}" y="${6 + 42}" font-family="Inter" font-weight="600" font-size="29" letter-spacing="-.5" fill="${TEXT}">${label}</text>
</svg>`;

  return { square, phone, android, androidGlass, androidCanvas, iconSvg, social, badge, small };
}
