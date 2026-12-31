import { readFileSync } from "node:fs";
import type { Theme } from "./app/calls";

export interface Area { x: number; y: number; width: number; height: number }
/** How the window was when it closed, and whether it showed the library on this computer or a sidebar, which the next page probably has too. Without a place it opens in the middle of the screen. */
export interface Place { bounds: Partial<Area> & Pick<Area, "width" | "height">; maximized: boolean; theme: Theme; here?: boolean; rail?: "open" | "closed" }

export const smallest = { width: 480, height: 360 };
const first: Place = { bounds: { width: 1280, height: 860 }, maximized: false, theme: "system" };

/** A file that is damaged or not there is no reason to say anything. */
export function readPlace(path: string): Place {
  try {
    const { bounds, maximized, theme, here, rail } = JSON.parse(readFileSync(path, "utf8")), { x, y, width, height } = bounds;
    if (![x, y, width, height].every(Number.isInteger)) return first;
    return { bounds: { x, y, width, height }, maximized: maximized === true, theme: ["light", "dark"].includes(theme) ? theme : "system", ...here === true && { here }, ...(rail === "open" || rail === "closed") && { rail } };
  } catch { return first; }
}

const shared = (from: number, size: number, start: number, length: number) => Math.max(0, Math.min(from + size, start + length) - Math.max(from, start));
const between = (least: number, value: number, most: number) => Math.max(least, Math.min(value, most));

/** Where the window opens: where it was if all of it is still on a screen, and else on the screen that shows the most of it. `areas` are the free parts of the screens, the main one first. */
export function fit({ x = NaN, y = NaN, width, height }: Place["bounds"], areas: Area[]): Area {
  const on = (area: Area) => shared(x, width, area.x, area.width) * shared(y, height, area.y, area.height) || 0;
  const corners = [x, x + width - 1].flatMap(left => [y, y + height - 1].map(top => ({ left, top })));
  const seen = corners.every(({ left, top }) => areas.some(area => left >= area.x && left < area.x + area.width && top >= area.y && top < area.y + area.height));
  if (seen && width >= smallest.width && height >= smallest.height) return { x, y, width, height };
  const area = areas.reduce((best, next) => on(next) > on(best) ? next : best);
  const size = { width: Math.max(smallest.width, Math.min(width, area.width)), height: Math.max(smallest.height, Math.min(height, area.height)) };
  const place = (at: number, start: number, room: number) => Math.max(start, on(area) ? between(start, at, start + room) : start + Math.round(room / 2));
  return { x: place(x, area.x, area.width - size.width), y: place(y, area.y, area.height - size.height), ...size };
}
