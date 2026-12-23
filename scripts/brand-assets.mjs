import sharp from "sharp";
import { writeFileSync } from "node:fs";

import identity from "../packages/contracts/src/identity.json" with { type: "json" };

const ACCENT = identity.color;
const label = identity.name.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const TILE = "#18171a";
const TILE_DARK_MODE = "#2b2a2e"; // the tile on a dark browser tab, lifted so its edge still reads
const TEXT = "#f3f1ee";
const TEXT_MUTED = "#a9a5a0";
const SPARKLE = identity.mark;
const GLYPH = 0.6; // sparkle box as a share of the tile edge
const GLYPH_SMALL = 0.72; // optical size for the favicon and the 16–48px icons, where 0.6 reads as a speck
const RADIUS = 0.25; // tile corner radius as a share of the tile edge

const sparkle = (x, y, size, attributes = `fill="${ACCENT}"`) => `<path transform="translate(${x} ${y}) scale(${size / 24})" ${attributes} d="${SPARKLE}"/>`;
const png = (svg) => sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer();
const tile = (x, y, size, { radius = size * RADIUS, fill = TILE, glyph = GLYPH } = {}) => `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${radius}" fill="${fill}"/>
  ${sparkle(x + (size * (1 - glyph)) / 2, y + (size * (1 - glyph)) / 2, size * glyph)}`;
const square = (size, options) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${tile(0, 0, size, options)}</svg>`;

const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
  <style>.tile{fill:${TILE}}@media (prefers-color-scheme:dark){.tile{fill:${TILE_DARK_MODE}}}</style>
  <rect class="tile" width="32" height="32" rx="${32 * RADIUS}"/>
  ${sparkle((32 * (1 - GLYPH_SMALL)) / 2, (32 * (1 - GLYPH_SMALL)) / 2, 32 * GLYPH_SMALL)}
</svg>
`;

const social = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="${TILE}"/>
  ${tile(96, 96, 128, { fill: TILE_DARK_MODE })}
  <text x="96" y="468" font-family="Inter" font-weight="600" font-size="104" letter-spacing="-2.6" fill="${TEXT}">${label}</text>
  <text x="96" y="534" font-family="Inter" font-weight="500" font-size="32" fill="${TEXT_MUTED}">Shared home for your agents’ pages, reports and documents</text>
</svg>`;

const BADGE_W = identity.badgeWidth, BADGE_H = 64;
const badge = `<svg xmlns="http://www.w3.org/2000/svg" width="${BADGE_W + 16}" height="${BADGE_H + 16}" viewBox="0 0 ${BADGE_W + 16} ${BADGE_H + 16}">
  <defs><filter id="s" x="-20%" y="-40%" width="140%" height="180%"><feDropShadow dx="0" dy="2" stdDeviation="4" flood-color="#000" flood-opacity=".18"/></filter></defs>
  <rect x="8" y="6" width="${BADGE_W}" height="${BADGE_H}" rx="16" fill="${TILE}" filter="url(#s)"/>
  ${sparkle(8 + 18, 6 + 14, 36)}
  <text x="${8 + 66}" y="${6 + 42}" font-family="Inter" font-weight="600" font-size="29" letter-spacing="-.5" fill="${TEXT}">${label}</text>
</svg>`;

function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, e); header.writeUInt8(size >= 256 ? 0 : size, e + 1);
    header.writeUInt16LE(1, e + 4); header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(data.length, e + 8); header.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((image) => image.data)]);
}

writeFileSync("public/icon.svg", iconSvg);
writeFileSync("public/brand/social.png", await png(social));
writeFileSync("public/brand/og-badge.png", await png(badge));
writeFileSync("public/icon.png", await png(square(256)));
writeFileSync("public/apple-icon.png", await png(square(180, { radius: 0 })));
writeFileSync("public/favicon.ico", ico(await Promise.all([16, 32, 48].map(async (size) => ({ size, data: await png(square(size, { glyph: GLYPH_SMALL })) })))));
console.log("brand assets written");
