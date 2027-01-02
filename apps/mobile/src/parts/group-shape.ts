/** Where everything of the reader's group is. The surface is measured from the corner of the button that stays where it is, and all that lies on it from
    the corner of the surface. All of it can be drawn halfway between two shapes. It runs on the thread that draws, so a page that keeps the app busy does not stop a movement. */

/** How far it is from one shape to the next: `open` from the button to the row, `more` from the row to the menu. `right` and `down` say where it opens to. All from 0 to 1. */
export interface Way { open: number; more: number; right: number; down: number }
export interface Parts {
  /** The height and width of a button. */
  size: number;
  /** How wide the row is, with what is between its buttons. */
  row: number;
  /** What stands beside the button, and in the open group on a line of its own. */
  tag?: { width: number; height: number };
  menu: { width: number; height: number };
}
export interface Box { x: number; y: number; width: number; height: number }
/** What the group may use. */
export interface Area { left: number; top: number; right: number; bottom: number }

/** Around the buttons of the open group, and between them. */
export const pad = 4, gap = 2;
/** Before and after a text. */
const margin = 14;

const between = (from: number, to: number, part: number) => { "worklet"; return from + (to - from) * part; };
/** Something of this length that begins `before` the button, or ends as far behind it. */
const along = (before: number, length: number, size: number, part: number) => { "worklet"; return between(size + before - length, -before, part); };
export const within = (value: number, least: number, most: number) => { "worklet"; return Math.max(least, Math.min(value, Math.max(least, most))); };

/** How much the words are seen beside "…" while there is `room` for a part of them. They are drawn at their whole width at once, and would lie over the dots, which begin a margin inside their button. */
export const seenWords = (width: number, room: number) => { "worklet"; return within(2 - 2 * (width - room) / margin, 0, 1); };

export function shape({ open, more, right, down }: Way, { size, row, tag, menu }: Parts) {
  "worklet";
  const line = tag ? Math.max(40, tag.height + 12) : 0, words = tag ? tag.width + margin : 0, high = size + 2 * pad + line;
  const rowWidth = Math.max(row + 2 * pad, words + margin), menuWidth = Math.max(rowWidth, menu.width);
  const rest = { width: size + words, height: Math.max(size, tag ? tag.height + 12 : 0) };
  const width = between(between(rest.width, rowWidth, open), menuWidth, more), height = between(rest.height, high, open) + menu.height * more;
  const wide = between(rowWidth, menuWidth, more), restY = (size - rest.height) / 2;
  const surface = { x: along(pad * open, width, size, right), y: between(restY, along(pad, high + menu.height * more, size, down), open), width, height };
  // Relative to the fixed button. Fade through the padding before the menu reaches the row.
  const menuY = along(-size - pad - line, menu.height, size, down);
  const opacity = within(Math.max(menuY - size, -menuY - menu.height) / pad, 0, 1);
  return {
    surface,
    button: { x: -surface.x, y: -surface.y },
    /** From one button of the row to the next one. Before it opens they lie nearer to each other. */
    step: (right * 2 - 1) * (size + gap) * between(.45, 1, open),
    tag: {
      x: between(along(-size, tag?.width ?? 0, size, right), along(pad, wide, size, right) + margin, open) - surface.x,
      y: between((size - (tag?.height ?? 0)) / 2, along(-size - pad, line, size, down) + (line - (tag?.height ?? 0)) / 2, open) - surface.y,
    },
    /** Buttons, words and menu that change places when it turns to the other side are gone while they cross. */
    seen: within(4 * Math.min(Math.abs(right * 2 - 1), between(1, Math.abs(down * 2 - 1), open)) - 2, 0, 1),
    menu: { x: along(pad, menuWidth, size, right) - surface.x, y: menuY - surface.y, width: menuWidth, opacity },
  };
}

/** The nearest place of the button where all of the group is in the area. The open one may come nearer to the edge `by` the space around its buttons, so that they stay where they are. */
export function fit(at: { x: number; y: number }, { x, y, width, height }: Box, area: Area, by: number) {
  "worklet";
  return { x: within(at.x, area.left - by - x, area.right + by - x - width), y: within(at.y, area.top - by - y, area.bottom + by - y - height) };
}

/** Beside the way back at the top left, or below it if there is no room or that is nearer and high enough. The width of the menu counts from the start, so that More does not move the group once more. */
export function clear(at: { x: number; y: number }, { surface, menu }: Pick<ReturnType<typeof shape>, "surface" | "menu">, { left, top, right, bottom }: Area, size: number) {
  "worklet";
  const from = at.x + surface.x + menu.x, x = left + size + 8 - from, y = top + size + 8 - (at.y + surface.y);
  if (x <= 0 || y <= 0) return at;
  return (x <= y || at.y + y + surface.y + surface.height > bottom + pad) && from + x + menu.width <= right + pad ? { x: at.x + x, y: at.y } : { x: at.x, y: at.y + y };
}
