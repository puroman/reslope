import { createContext } from "react";

/** The color of the page at the clock, for a sheet over it. Without a page the app's own background is there. */
export const Behind = createContext<string | undefined>(undefined);

/** Whether white is easier to read on this color than black. It is written as #rrggbb. */
export function isDark(color: string) {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map(at => (Number.parseInt(color.slice(at, at + 2), 16) / 255) ** 2.2);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue < 0.18;
}
