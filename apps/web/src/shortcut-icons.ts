import { shortcutInk, shortcutTiles, type ShortcutIcon } from "@reslope/contracts/launch";
export { shortcutIcons, type ShortcutIcon } from "@reslope/contracts/launch";

export function shortcutIcon(value: unknown): ShortcutIcon {
  return value === "blue" || value === "green" ? value : "reslope";
}

export const iconQuery = (icon: ShortcutIcon) => icon === "reslope" ? "" : "?icon=" + icon;
export const iconPath = (icon: ShortcutIcon, size: 192 | 512) => `/launch/icons/${icon}-${size}.png`;

// Same geometry as the phone's icon picker. Only fixed paths reach the rasterizer.
export function shortcutArtwork(icon: ShortcutIcon, size: 192 | 512) {
  const art = {
    reslope: '<circle cx="60" cy="60" r="28" stroke-width="10" />',
    blue: '<path d="M34 88V72M60 88V52M86 88V32" stroke-linecap="round" stroke-width="14" />',
    green: '<path d="M28 55L49 76L92 33" stroke-width="10" />',
  };
  const key = shortcutIcon(icon);
  const side = size === 192 ? 192 : 512;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}" viewBox="0 0 120 120">
    <rect width="120" height="120" rx="28" fill="${shortcutTiles[key]}"/>
    <g stroke="${shortcutInk}" fill="none">${art[key]}</g>
  </svg>`;
}
