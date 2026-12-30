export const shortcutIcons = ["reslope", "blue", "green"] as const;
export type ShortcutIcon = typeof shortcutIcons[number];

export function shortcutIcon(value: unknown): ShortcutIcon {
  return value === "blue" || value === "green" ? value : "reslope";
}

export const iconQuery = (icon: ShortcutIcon) => icon === "reslope" ? "" : "?icon=" + icon;
export const iconPath = (icon: ShortcutIcon, size: 192 | 512) => `/launch/icons/${icon}-${size}.png`;

// The ring of public/icon.svg. Only these fixed palettes and dimensions reach the rasterizer.
export function shortcutArtwork(icon: ShortcutIcon, size: 192 | 512) {
  const [tile, ring] = {
    reslope: ["#18171a", "#76ded3"], blue: ["#2345aa", "#d9ebff"], green: ["#095d4a", "#cbff91"],
  }[shortcutIcon(icon)];
  const side = size === 192 ? 192 : 512;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}" viewBox="0 0 32 32">
    <rect width="32" height="32" rx="8" fill="${tile}"/>
    <circle cx="16" cy="16" r="7.68" fill="none" stroke="${ring}" stroke-width="5.76"/>
  </svg>`;
}
