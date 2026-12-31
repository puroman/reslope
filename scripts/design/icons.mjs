/** The drawings with the installation's mark, as SVG. `scripts/brand-assets.mjs` writes them to files. */
const TILE = "#18171a";
const TILE_DARK_MODE = "#2b2a2e"; // the tile on a dark browser tab, lifted so its edge still reads
const TEXT = "#f3f1ee";
const TEXT_MUTED = "#a9a5a0";
const GLYPH = 0.6; // sparkle box as a share of the tile edge
const GLYPH_SMALL = 0.72; // optical size for the favicon and the 16–48px icons, where 0.6 reads as a speck
const RADIUS = 0.25; // tile corner radius as a share of the tile edge

export function drawings({ name, mark, color, badgeWidth }) {
  const label = name.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const sparkle = (x, y, size, attributes = `fill="${color}"`) => `<path transform="translate(${x} ${y}) scale(${size / 24})" ${attributes} d="${mark}"/>`;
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

  const BADGE_W = badgeWidth, BADGE_H = 64;
  const badge = `<svg xmlns="http://www.w3.org/2000/svg" width="${BADGE_W + 16}" height="${BADGE_H + 16}" viewBox="0 0 ${BADGE_W + 16} ${BADGE_H + 16}">
  <defs><filter id="s" x="-20%" y="-40%" width="140%" height="180%"><feDropShadow dx="0" dy="2" stdDeviation="4" flood-color="#000" flood-opacity=".18"/></filter></defs>
  <rect x="8" y="6" width="${BADGE_W}" height="${BADGE_H}" rx="16" fill="${TILE}" filter="url(#s)"/>
  ${sparkle(8 + 18, 6 + 14, 36)}
  <text x="${8 + 66}" y="${6 + 42}" font-family="Inter" font-weight="600" font-size="29" letter-spacing="-.5" fill="${TEXT}">${label}</text>
</svg>`;

  return { square, iconSvg, social, badge, small: size => square(size, { glyph: GLYPH_SMALL }) };
}
