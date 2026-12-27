export interface Box { left: number; top: number; right: number; bottom: number }
/** Where a person put the group: at an edge of the window, and how far along it, from 0 to 1. */
export interface Place { edge: "left" | "right" | "top" | "bottom"; along: number }
export const USUAL: Place = { edge: "right", along: .88 };

/** The button alone, the button with its row, and both with the menu. */
export type Stage = "rest" | "open" | "menu";
/** The sizes of what the group holds. The row begins with the button. */
export interface Parts {
  button: number;
  row: { width: number; height: number };
  /** The words beside the button at rest, and the line that they get in the open group. */
  words: number;
  line: { width: number; height: number };
  menu: number;
}
export interface Shape {
  /** The upper left corner of the button. All other numbers count from there. */
  x: number; y: number;
  /** The row grows to the left, the menu upwards. */
  leftwards: boolean; upwards: boolean;
  surface: Box;
  /** The room for the menu, which scrolls in less than it needs. */
  menu: number;
}

/** The surface around the open row. */
export const RIM = 4;
export const MENU_WIDTH = 274;
const LEAST_MENU = 132, GAP = 8;
/** A narrow window has no room for the row on both sides of its middle, so the group stands at its sides only. */
const NARROW = 560;

const clamp = (value: number, least: number, most: number) => Math.max(least, Math.min(value, Math.max(least, most)));
const meet = (one: Box, other: Box) => one.left < other.right && other.left < one.right && one.top < other.bottom && other.top < one.bottom;

/** The edge that counts in a window of this width. */
function here({ edge, along }: Place, wide: boolean): Place {
  if (wide || edge === "left" || edge === "right") return { edge, along };
  return { edge: along < .5 ? "left" : "right", along: edge === "top" ? 0 : 1 };
}
const isWide = (area: Box) => area.right - area.left >= NARROW;

function corner(place: Place, area: Box, size: number) {
  const { edge, along } = here(place, isWide(area));
  const right = area.right - size, bottom = area.bottom - size;
  return {
    x: edge === "left" ? area.left : edge === "right" ? right : area.left + (right - area.left) * along,
    y: edge === "top" ? area.top : edge === "bottom" ? bottom : area.top + (bottom - area.top) * along,
  };
}

/** The place for a button that was dropped here with `surface` around it. */
export function placeAt(x: number, y: number, surface: Box, rim: number, area: Box, size: number): Place {
  const gaps = { left: x + surface.left - area.left, right: area.right - x - surface.right,
    ...(isWide(area) && { top: y + surface.top - area.top, bottom: area.bottom - y - surface.bottom }) };
  const edge = (Object.keys(gaps) as Place["edge"][]).reduce((nearest, next) => gaps[next]! < gaps[nearest]! ? next : nearest);
  // The surface stays under the finger. Where it now has to grow the other way, the button goes to its other end.
  const leftwards = surface.left < -rim, fits = x + size / 2 > (area.left + area.right) / 2 === leftwards;
  const start = fits ? x : leftwards ? x + surface.left + rim : x + surface.right - rim - size;
  const across = edge === "top" || edge === "bottom";
  return { edge, along: clamp(across ? (start - area.left) / (area.right - area.left - size) : (y - area.top) / (area.bottom - area.top - size), 0, 1) };
}

/** The next place for an arrow key: along the edge, or to the edge across. */
export function placeAfter(place: Place, key: string, area: Box): Place | null {
  const to = ({ ArrowLeft: "left", ArrowRight: "right", ArrowUp: "top", ArrowDown: "bottom" } as const)[key];
  if (!to) return null;
  const { edge, along } = here(place, isWide(area)), sides = (one: string) => one === "left" || one === "right";
  return sides(to) === sides(edge) ? { edge: to, along } : { edge, along: clamp(along + (to === "left" || to === "top" ? -.1 : .1), 0, 1) };
}

/**
 * How the group stands. The button stays where the person put it; only where that leaves too little room does it make way.
 * `taken` is what the group never lies on, for example Back and an open panel. Null means that not even the button has room.
 */
export function shapeOf(stage: Stage, place: Place, area: Box, taken: readonly Box[], parts: Parts): Shape | null {
  const { button, row, words, line } = parts, rest = stage === "rest";
  const spot = corner(place, area, button);
  const leftwards = spot.x + button / 2 > (area.left + area.right) / 2, upwards = spot.y + button / 2 > (area.top + area.bottom) / 2;
  const rim = rest ? 0 : RIM;
  const width = rest ? button + words : Math.max(row.width + 2 * RIM, line.width, stage === "menu" ? MENU_WIDTH : 0);
  const height = rest ? button : row.height + 2 * RIM + line.height;
  // The open row stands so that the menu needs no other place.
  const wanted = rest ? width : Math.max(width, MENU_WIDTH);

  function within(room: Box): Shape & { fits: boolean } {
    const outer = { left: room.left - rim, top: room.top - rim, right: room.right + rim, bottom: room.bottom + rim };
    const menu = stage === "menu" ? Math.min(parts.menu, Math.max(0, outer.bottom - outer.top - height)) : 0;
    const around = (across: number): Box => ({
      left: leftwards ? button + rim - across : -rim, right: leftwards ? button + rim : across - rim,
      top: upwards ? -rim - (height - 2 * rim - (rest ? button : row.height)) - menu : -rim,
      bottom: upwards ? (rest ? button : row.height) + rim : height - rim + menu,
    });
    const need = around(wanted);
    return {
      x: clamp(spot.x, outer.left - need.left, outer.right - need.right), y: clamp(spot.y, outer.top - need.top, outer.bottom - need.bottom),
      leftwards, upwards, surface: around(width), menu,
      fits: outer.right - outer.left >= wanted && outer.bottom - outer.top >= height + (stage === "menu" ? Math.min(parts.menu, LEAST_MENU) : 0),
    };
  }
  const outline = ({ x, y, surface }: Shape): Box => ({ left: x + surface.left, right: x + surface.right, top: y + surface.top, bottom: y + surface.bottom });

  let room = area, shape = within(room);
  for (const box of taken) {
    if (!meet(outline(shape), { left: box.left - GAP + 1, top: box.top - GAP + 1, right: box.right + GAP - 1, bottom: box.bottom + GAP - 1 })) continue;
    // Beside it or below it, above it or before it: whatever is nearest.
    const sides: Box[] = [{ ...room, left: box.right + GAP + rim }, { ...room, top: box.bottom + GAP + rim }, { ...room, right: box.left - GAP - rim }, { ...room, bottom: box.top - GAP - rim }];
    const way = (next: Shape) => Math.hypot(next.x - spot.x, next.y - spot.y);
    const free = sides.map(side => ({ side, next: within(side) })).filter(({ next }) => next.fits)
      .sort((one, other) => way(one.next) - way(other.next))[0];
    if (!free) {
      if (rest) return null;
      continue;
    }
    room = free.side;
    shape = free.next;
  }
  return shape;
}
