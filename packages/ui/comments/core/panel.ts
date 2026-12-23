export interface Point { x: number; y: number }
/** The part of the window the panel can use. */
export interface Room { width: number; height: number }
export interface Box extends Room { left: number; top: number }
/** What the reader chose. A height of 0 follows the contents; `dock` is the width at a side. Browsers hold it in this form. */
export interface PanelSize { width: number; height: number; dock: number }
export type Side = "left" | "right";
export type Edge = "e" | "w" | "s" | "sw" | "se";

export const usualSize: PanelSize = { width: 380, height: 0, dock: 380 };
const LEAST = { width: 300, height: 200 }, WIDEST_DOCK = 720;
/** Free space around the floating panel: to the sides, to the header and to the reply box. */
const MARGIN = 8, HEADER = 60, REPLY_BOX = 84;
/** Dropping the panel this close to a side docks it. */
const DOCK_ZONE = 64;

/** The upper limit gives way when the window has no room for both. */
const between = (least: number, value: number, most: number) => Math.max(least, Math.min(most, value));

export function parseSize(text: string | null): PanelSize {
  try {
    const { width, height, dock } = JSON.parse(text ?? "null");
    if ([width, height, dock].every(Number.isFinite)) return { width, height, dock };
  } catch { /* Nothing usable is stored. */ }
  return usualSize;
}

/** Where the floating panel stands: where the reader put it, else beside the pin of the open discussion, else in the lower right corner. */
export function floatingBox({ size, contents, put, pin, room }: {
  size: PanelSize; /** The height of what is inside, or 0 while unknown. */ contents: number; put: Point | null; pin: Point | null; room: Room;
}): Box & { mostHeight: number } {
  const mostHeight = Math.max(LEAST.height, room.height - HEADER - REPLY_BOX);
  const width = between(LEAST.width, size.width, room.width - 2 * MARGIN);
  const height = size.height ? between(LEAST.height, size.height, mostHeight) : Math.min(contents || 320, mostHeight);
  const lowest = room.height - height - REPLY_BOX;
  const corner = { x: room.width - width - 20, y: lowest };
  const beside = pin && { x: pin.x >= width + 24 ? pin.x - width - 16 : pin.x + 16, y: pin.y - height / 2 };
  const { x, y } = put ?? beside ?? corner;
  return { left: between(MARGIN, x, room.width - width - MARGIN), top: between(HEADER, y, lowest), width, height, mostHeight };
}

/** Moves one edge or corner of the panel. The opposite one stays, and so does a side that is not pulled. */
export function resized(edge: Edge, from: Box, by: Point, size: PanelSize, room: Room): { size: PanelSize; put: Point } {
  const right = from.left + from.width, next = { ...size };
  if (edge.includes("w")) next.width = between(LEAST.width, from.width - by.x, right - MARGIN);
  if (edge.includes("e")) next.width = between(LEAST.width, from.width + by.x, room.width - from.left - MARGIN);
  if (edge.includes("s")) next.height = between(LEAST.height, from.height + by.y, room.height - from.top - REPLY_BOX + MARGIN);
  return { size: next, put: { x: edge.includes("w") ? right - next.width : from.left, y: from.top } };
}

export const dockLimits = (room: Room) => ({ least: LEAST.width, most: Math.min(WIDEST_DOCK, room.width * 0.6) });
export function dockWidth(wanted: number, room: Room) {
  const { least, most } = dockLimits(room);
  return between(least, wanted, most);
}
export const sideAt = (x: number, room: Room): Side | null => x < DOCK_ZONE ? "left" : x > room.width - DOCK_ZONE ? "right" : null;

/** How high the sheet on a phone stands. */
const STEPS = ["mini", "peek", "full"] as const;
export type SheetStep = typeof STEPS[number];
export const toggled = (step: SheetStep): SheetStep => step === "full" ? "peek" : "full";
/** Where a swipe on the handle takes the sheet; null closes it. A long swipe takes two steps, and a tap toggles. */
export function swiped(step: SheetStep, down: number): SheetStep | null {
  if (Math.abs(down) < 8) return toggled(step);
  const at = STEPS.indexOf(step), by = Math.abs(down) > 240 ? 2 : 1;
  if (down < -35) return STEPS[Math.min(STEPS.length - 1, at + by)]!;
  if (down > 60) return at === 0 ? null : STEPS[Math.max(0, at - by)]!;
  return step;
}
